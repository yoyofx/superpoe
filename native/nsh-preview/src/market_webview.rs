//! Persistent realm controllers adapted from the Windows NSH trade PoC.

use std::{
    cell::{Cell, RefCell},
    path::PathBuf,
    rc::{Rc, Weak},
    sync::{Arc, Mutex},
};

use crate::market_search::{Capture, Routes, SearchStore};
use crate::{
    LuaRuntime,
    market_favorites::EquipmentRepository,
    price_check::{PriceCheck, PriceIdentity},
};
use nsh_platform_windows::{ComponentContext, NativeComponent, windows};
use serde_json::{Value, json};
use url::Url;

mod cards;
mod favorites;
mod live;
mod price;
mod search;
use webview2_com::{
    ClearBrowsingDataCompletedHandler, CreateCoreWebView2ControllerCompletedHandler,
    CreateCoreWebView2EnvironmentCompletedHandler, DownloadStartingEventHandler,
    LaunchingExternalUriSchemeEventHandler, Microsoft::Web::WebView2::Win32::*,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
    NewWindowRequestedEventHandler, PermissionRequestedEventHandler, SourceChangedEventHandler,
    WindowCloseRequestedEventHandler, take_pwstr,
};
use windows::{
    Win32::{
        Foundation::{E_FAIL, HWND, LPARAM, LRESULT, RECT, WPARAM},
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    },
    core::{BOOL, Error, HSTRING, Interface, PCWSTR, PWSTR, Result, w},
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Realm {
    Cn,
    Global,
}

impl Realm {
    pub fn profile(self) -> &'static str {
        match self {
            Self::Cn => "cn",
            Self::Global => "global",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Cn => "国服",
            Self::Global => "国际服",
        }
    }

    pub(crate) fn host(self) -> &'static str {
        match self {
            Self::Cn => "poe.game.qq.com",
            Self::Global => "www.pathofexile.com",
        }
    }

    fn login(self) -> &'static str {
        match self {
            Self::Cn => "https://poe.game.qq.com/login?redir=%2Ftrade2",
            Self::Global => "https://www.pathofexile.com/login?redirect=%2Ftrade2",
        }
    }

    fn allows(self, url: &str, smoke_port: Option<u16>) -> bool {
        if url == "about:blank" {
            return true;
        }
        let Ok(url) = Url::parse(url) else {
            return false;
        };
        let Some(host) = url.host_str() else {
            return false;
        };
        if !url.username().is_empty() || url.password().is_some() {
            return false;
        }
        if let Some(port) = smoke_port {
            return url.scheme() == "http" && host == "localhost" && url.port() == Some(port);
        }
        let allowed = match self {
            Self::Cn => ["qq.com", "wegame.com.cn"],
            Self::Global => ["pathofexile.com", "steamcommunity.com"],
        };
        url.scheme() == "https"
            && url.port().is_none()
            && allowed.iter().any(|domain| {
                host == *domain || host.strip_suffix(domain).is_some_and(|p| p.ends_with('.'))
            })
    }
}

pub struct Environment {
    data: PathBuf,
    searches: Rc<SearchStore>,
    live_targets: Arc<crate::live_targets::LiveTargetStore>,
    equipment: Arc<EquipmentRepository>,
    price_check: Arc<PriceCheck>,
    waiting: RefCell<Vec<Weak<Market>>>,
    ready: std::cell::OnceCell<Result<ICoreWebView2Environment10>>,
}

impl Environment {
    pub fn new(
        data: PathBuf,
        search_root: PathBuf,
        live_targets: Arc<crate::live_targets::LiveTargetStore>,
        equipment: Arc<EquipmentRepository>,
        repo: PathBuf,
        runtime: LuaRuntime,
    ) -> Self {
        Self {
            data,
            live_targets,
            searches: Rc::new(SearchStore::new(search_root)),
            equipment,
            price_check: Arc::new(PriceCheck::new(repo, runtime)),
            waiting: RefCell::default(),
            ready: Default::default(),
        }
    }

    fn request(self: &Rc<Self>, market: &Rc<Market>) {
        if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some() {
            market.say("unavailable");
            return;
        }
        if let Some(environment) = self.ready.get() {
            market.start(environment);
            return;
        }
        let waiting = {
            let mut queue = self.waiting.borrow_mut();
            queue.push(Rc::downgrade(market));
            queue.len()
        };
        if waiting != 1 {
            return;
        }
        let environment = self.clone();
        let data = HSTRING::from(self.data.as_os_str());
        let started = unsafe {
            CreateCoreWebView2EnvironmentWithOptions(
                PCWSTR::null(),
                &data,
                None,
                &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(
                    move |status, env| {
                        environment.finish(
                            status
                                .and_then(|()| env.ok_or_else(missing))
                                .and_then(|env| env.cast()),
                        );
                        Ok(())
                    },
                )),
            )
        };
        if let Err(err) = started {
            self.finish(Err(err));
        }
    }

    fn finish(&self, result: Result<ICoreWebView2Environment10>) {
        let environment = self.ready.get_or_init(|| {
            result.and_then(|env| {
                let mut path = PWSTR::null();
                unsafe {
                    env.UserDataFolder(&mut path)?;
                }
                let actual = PathBuf::from(take_pwstr(path));
                if actual != self.data
                    && !actual.canonicalize().is_ok_and(|actual| {
                        self.data
                            .canonicalize()
                            .is_ok_and(|expected| actual == expected)
                    })
                {
                    return Err(Error::new(E_FAIL, "WebView2 改用了另一个用户数据目录"));
                }
                Ok(env)
            })
        });
        for market in self
            .waiting
            .take()
            .into_iter()
            .filter_map(|market| market.upgrade())
        {
            market.start(environment);
        }
    }
}

pub struct Pane(Option<Rc<Market>>);

impl Pane {
    pub fn new(
        context: ComponentContext,
        realm: Realm,
        environment: &Rc<Environment>,
        smoke: Option<u16>,
    ) -> Self {
        let window = match Window::new(None, w!("")) {
            Ok(window) => window,
            Err(err) => {
                log::warn!("Cannot create market pane: {:?}", err.code());
                context.emit("status", json!({"state":"unavailable", "ready":false, "busy":false, "realm":realm.profile()}));
                return Self(None);
            }
        };
        let market = Rc::new(Market {
            window,
            popup: RefCell::default(),
            context,
            realm,
            smoke,
            busy: Cell::new(false),
            ready: Cell::new(false),
            routes: Routes::new(realm, smoke),
            capture: RefCell::default(),
            searches: environment.searches.clone(),
            live_targets: environment.live_targets.clone(),
            live: RefCell::new(live::Live::new(
                environment.live_targets.read(realm).ok().flatten(),
            )),
            equipment: environment.equipment.clone(),
            price_check: environment.price_check.clone(),
            listing_selection: RefCell::default(),
            card_target: RefCell::default(),
            card_context: Cell::default(),
            affix_draft: RefCell::default(),
            next_affix_draft: Cell::new(0),
        });
        market.window.0.market.replace(Rc::downgrade(&market));
        environment.request(&market);
        Self(Some(market))
    }
}

impl NativeComponent for Pane {
    fn window(&self) -> Option<HWND> {
        self.0.as_ref()?.window.0.hwnd.get()
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        if let ("shown", Some(market), Some(shown)) =
            (name, &self.0, value.and_then(Value::as_bool))
        {
            market.window.0.shown.set(shown);
            if let Some(controller) = market.window.0.controller.borrow().as_ref() {
                let _ = unsafe { controller.SetIsVisible(shown) };
            }
        }
    }

    fn command(&mut self, name: &str, args: &Value) {
        if let Some(market) = &self.0 {
            market.command(name, args);
        }
    }
}

struct Market {
    window: Window,
    popup: RefCell<Option<Window>>,
    context: ComponentContext,
    realm: Realm,
    smoke: Option<u16>,
    busy: Cell<bool>,
    ready: Cell<bool>,
    routes: Routes,
    capture: RefCell<Capture>,
    searches: Rc<SearchStore>,
    live_targets: Arc<crate::live_targets::LiveTargetStore>,
    live: RefCell<live::Live>,
    equipment: Arc<EquipmentRepository>,
    price_check: Arc<PriceCheck>,
    listing_selection: RefCell<Option<favorites::Selection>>,
    card_target: RefCell<Option<cards::CardTarget>>,
    card_context: Cell<Option<u64>>,
    affix_draft: RefCell<Option<price::AffixDraft>>,
    next_affix_draft: Cell<u32>,
}

impl Market {
    fn home(&self) -> String {
        match self.smoke {
            Some(port) => format!("http://localhost:{port}/start/{}", self.realm.profile()),
            None => format!("https://{}/trade2", self.realm.host()),
        }
    }

    fn is_busy(&self) -> bool {
        self.busy.get()
    }

    fn set_busy(&self, busy: bool) {
        self.busy.set(busy);
    }

    fn say(&self, state: &'static str) {
        self.context.emit("status", json!({"realm": self.realm.profile(), "state": state, "busy": self.is_busy(), "ready": self.ready.get()}));
    }

    fn error(&self, state: &'static str, error: &Error) {
        // WebView errors can contain a login URL. Only record the HRESULT.
        log::warn!(
            "Market {} {state}: {:?}",
            self.realm.profile(),
            error.code()
        );
        self.say(state);
    }

    fn start(self: &Rc<Self>, environment: &Result<ICoreWebView2Environment10>) {
        let env = match environment {
            Ok(env) => env.clone(),
            Err(err) => return self.error("unavailable", err),
        };
        let Some(hwnd) = self.window.0.hwnd.get() else {
            return;
        };
        let weak = Rc::downgrade(self);
        let env_for_popup = env.clone();
        let result = create_controller(&env, hwnd, self.realm, move |controller| {
            let Some(market) = weak.upgrade() else {
                close_late(controller);
                return;
            };
            let result = controller.and_then(|controller| market.attach(controller, env_for_popup));
            if let Err(err) = result {
                market.error("unavailable", &err);
            }
        });
        if let Err(err) = result {
            self.error("unavailable", &err);
        }
    }

    fn attach(
        self: &Rc<Self>,
        controller: ICoreWebView2Controller,
        env: ICoreWebView2Environment10,
    ) -> Result<()> {
        self.window.0.bind(controller)?;
        let core = self.window.0.core()?;
        let weak = Rc::downgrade(self);
        let listing_owner = weak.clone();
        unsafe {
            configure(&core, self.realm, self.smoke)?;
            core.add_SourceChanged(
                &SourceChangedEventHandler::create(Box::new(move |core, args| {
                    if let Some(market) = listing_owner.upgrade() {
                        if let Some(core) = core {
                            market.stop_live(&core, "paused");
                        }
                        market.reset_listing_selection();
                        market.affix_draft.take();
                        let mut new_document = BOOL::default();
                        if let Some(args) = args {
                            args.IsNewDocument(&mut new_document)?;
                        }
                        if new_document.as_bool() {
                            market.card_context.set(None);
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
            core.add_NewWindowRequested(
                &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    args.SetHandled(true)?;
                    if let Some(market) = weak.upgrade() {
                        if let Err(err) = market.open_popup(&env, &args) {
                            market.error("popup-failed", &err);
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
        }
        if let Err(err) = self.observe_searches(&core) {
            self.error("capture-unavailable", &err);
        }
        if let Err(error) = self.start_card_adapter(&core) {
            log::warn!("Marketplace card adapter unavailable: {:?}", error.code());
        }
        navigate(&core, &self.home())?;
        self.ready.set(true);
        self.say("ready");
        self.emit_live();
        self.context.redraw();
        Ok(())
    }

    fn open_popup(
        self: &Rc<Self>,
        env: &ICoreWebView2Environment10,
        args: &ICoreWebView2NewWindowRequestedEventArgs,
    ) -> Result<()> {
        let mut uri = PWSTR::null();
        unsafe { args.Uri(&mut uri)? };
        if !self.realm.allows(&take_pwstr(uri), self.smoke) {
            return Ok(());
        }
        if self.is_busy()
            || self
                .popup
                .borrow()
                .as_ref()
                .is_some_and(|w| w.0.hwnd.get().is_some())
        {
            if !self.is_busy() {
                self.say("popup-active");
            }
            return Ok(());
        }
        let opener = self.window.0.hwnd.get().ok_or_else(missing)?;
        let owner = unsafe { GetAncestor(opener, GA_ROOT) };
        let title = HSTRING::from(format!("SuperPoE2 · NSH {}登录弹窗", self.realm.label()));
        let popup = Window::new(Some(owner), &title)?;
        let hwnd = popup.0.hwnd.get().ok_or_else(missing)?;
        let weak_window = Rc::downgrade(&popup.0);
        let weak_market = Rc::downgrade(self);
        let pending = Deferral(unsafe { args.GetDeferral()? });
        let args = args.clone();
        self.popup.replace(Some(popup));
        let result = create_controller(env, hwnd, self.realm, move |controller| {
            let (Some(window), Some(market)) = (weak_window.upgrade(), weak_market.upgrade())
            else {
                close_late(controller);
                return;
            };
            let setup = controller.and_then(|controller| {
                window.bind(controller)?;
                let core = window.core()?;
                unsafe {
                    configure(&core, market.realm, market.smoke)?;
                    core.add_NewWindowRequested(
                        &NewWindowRequestedEventHandler::create(Box::new(|_, args| {
                            if let Some(args) = args {
                                args.SetHandled(true)?;
                            }
                            Ok(())
                        })),
                        &mut 0,
                    )?;
                    core.add_WindowCloseRequested(
                        &WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                            if let Some(hwnd) = weak_window.upgrade().and_then(|w| w.hwnd.get()) {
                                PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0))?;
                            }
                            Ok(())
                        })),
                        &mut 0,
                    )?;
                    // A new window must be unnavigated, and use the opener's environment and profile.
                    args.SetNewWindow(&core)
                }
            });
            drop(pending);
            match setup {
                Ok(()) => {
                    if let Some(hwnd) = window.hwnd.get() {
                        unsafe {
                            let _ = ShowWindow(hwnd, SW_SHOW);
                        }
                    }
                }
                Err(err) => {
                    market.popup.take();
                    market.error("popup-failed", &err);
                }
            }
        });
        if result.is_err() {
            self.popup.take();
        }
        result
    }

    fn command(self: &Rc<Self>, command: &str, args: &Value) {
        if !self.ready.get() {
            return;
        }
        let Ok(core) = self.window.0.core() else {
            return;
        };
        if args.is_null() {
            match command {
                "live-read" => return self.read_live(),
                "live-poll" => return self.poll_live(&core),
                "live-stop" => return self.stop_live(&core, "paused"),
                _ => {}
            }
        }
        if self.is_busy() {
            return;
        }
        match command {
            "favorite-listing" => return self.favorite_listing(&core, args),
            "price-draft-from-favorite" => return self.price_draft_from_favorite(args),
            "price-check" => return self.start_price_check(&core, args, false),
            "prepare-price-affixes" => return self.start_price_check(&core, args, true),
            "submit-price-affixes" => return self.submit_price_affixes(&core, args),
            _ => {}
        }
        if !args.is_null() {
            return;
        }
        let result = match command {
            "home" => navigate(&core, &self.home()),
            "login" if self.smoke.is_none() => navigate(&core, self.realm.login()),
            "reload" => {
                self.reset_listing_selection();
                unsafe { core.Reload() }
            }
            "clear" => self.clear(&core),
            "save-search" => return self.save_search(&core),
            "restore-search" => return self.restore_search(&core),
            "read-listings" => return self.read_listings(&core),
            "list-favorites" => return self.list_favorites(),
            "live-create" => return self.create_live_target(),
            "live-start" => return self.start_live(&core),
            _ => return,
        };
        if let Err(err) = result {
            self.set_busy(false);
            self.error(
                if command == "clear" {
                    "clear-failed"
                } else {
                    "navigation-failed"
                },
                &err,
            );
        }
    }

    fn run_worker(
        &self,
        job: impl FnOnce() -> MarketCompletion + Send + 'static,
    ) -> std::io::Result<()> {
        let Some(hwnd) = self.window.0.hwnd.get() else {
            return Err(std::io::Error::other("Marketplace window was closed"));
        };
        let hwnd = hwnd.0 as usize;
        let completion = self.window.0.completion.clone();
        std::thread::Builder::new()
            .spawn(move || {
                let result = job();
                if let Ok(mut slot) = completion.lock() {
                    *slot = Some(result);
                }
                // Wake the controller's STA; the message carries no application data.
                unsafe {
                    let _ = PostMessageW(
                        Some(HWND(hwnd as _)),
                        WM_MARKET_COMPLETED,
                        WPARAM(0),
                        LPARAM(0),
                    );
                }
            })
            .map(|_| ())
    }

    fn clear(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        self.stop_live(core, "paused");
        self.capture.replace(Capture::default());
        self.popup.take();
        self.set_busy(true);
        self.say("clearing");
        if source_url(core)? == "about:blank" {
            return self.clear_blank(core);
        }
        let token = Rc::new(Cell::new(0));
        let listener_token = token.clone();
        let weak = Rc::downgrade(self);
        // Leave the old document before clearing so it cannot re-seed storage.
        let mut registered = 0;
        unsafe {
            core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                    let (Some(core), Some(args), Some(market)) = (sender, args, weak.upgrade())
                    else {
                        return Ok(());
                    };
                    let _ = core.remove_NavigationCompleted(listener_token.get());
                    let mut success = BOOL::default();
                    let result = args.IsSuccess(&mut success).and_then(|()| {
                        if !success.as_bool() || source_url(&core)? != "about:blank" {
                            return Err(missing());
                        }
                        market.clear_blank(&core)
                    });
                    if let Err(err) = result {
                        market.set_busy(false);
                        market.error("clear-failed", &err);
                    }
                    Ok(())
                })),
                &mut registered,
            )?;
        }
        token.set(registered);
        let result = navigate(core, "about:blank");
        if result.is_err() {
            unsafe {
                let _ = core.remove_NavigationCompleted(registered);
            }
        }
        result
    }

    fn clear_blank(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        let profile = unsafe {
            core.cast::<ICoreWebView2_13>()?
                .Profile()?
                .cast::<ICoreWebView2Profile2>()?
        };
        let weak = Rc::downgrade(self);
        unsafe {
            profile.ClearBrowsingDataAll(&ClearBrowsingDataCompletedHandler::create(Box::new(
                move |status| {
                    if let Some(market) = weak.upgrade() {
                        market.set_busy(false);
                        match status
                            .and_then(|()| navigate(&market.window.0.core()?, &market.home()))
                        {
                            Ok(()) => market.say("cleared"),
                            Err(err) => market.error("clear-failed", &err),
                        }
                    }
                    Ok(())
                },
            )))
        }
    }
}

unsafe fn configure(core: &ICoreWebView2, realm: Realm, smoke: Option<u16>) -> Result<()> {
    unsafe {
        let profile = core.cast::<ICoreWebView2_13>()?.Profile()?;
        let mut name = PWSTR::null();
        let mut private = BOOL::default();
        profile.ProfileName(&mut name)?;
        let actual = take_pwstr(name);
        profile.IsInPrivateModeEnabled(&mut private)?;
        if actual != realm.profile() || private.as_bool() {
            return Err(Error::new(E_FAIL, "Unexpected market WebView2 profile"));
        }
        let settings = core.Settings()?;
        settings.SetAreHostObjectsAllowed(false)?;
        settings.SetIsWebMessageEnabled(false)?;
        settings.SetAreDevToolsEnabled(false)?;
        core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
                Ok(())
            })),
            &mut 0,
        )?;
        core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    if !realm.allows(&take_pwstr(uri), smoke) {
                        args.SetCancel(true)?;
                    }
                }
                Ok(())
            })),
            &mut 0,
        )?;
        core.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetCancel(true)?;
                    args.SetHandled(true)?;
                }
                Ok(())
            })),
            &mut 0,
        )?;
        core.cast::<ICoreWebView2_18>()?
            .add_LaunchingExternalUriScheme(
                &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
    }
    Ok(())
}

fn create_controller(
    env: &ICoreWebView2Environment10,
    hwnd: HWND,
    realm: Realm,
    done: impl FnOnce(Result<ICoreWebView2Controller>) + 'static,
) -> Result<()> {
    unsafe {
        let options = env.CreateCoreWebView2ControllerOptions()?;
        options.SetProfileName(&HSTRING::from(realm.profile()))?;
        options.SetIsInPrivateModeEnabled(false)?;
        env.CreateCoreWebView2ControllerWithOptions(
            hwnd,
            &options,
            &CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                move |status, controller| {
                    done(status.and_then(|()| controller.ok_or_else(missing)));
                    Ok(())
                },
            )),
        )
    }
}

fn source_url(core: &ICoreWebView2) -> Result<String> {
    let mut source = PWSTR::null();
    unsafe {
        core.Source(&mut source)?;
    }
    Ok(take_pwstr(source))
}

fn navigate(core: &ICoreWebView2, url: &str) -> Result<()> {
    unsafe { core.Navigate(&HSTRING::from(url)) }
}

fn missing() -> Error {
    Error::from_hresult(E_FAIL)
}

fn close_late(controller: Result<ICoreWebView2Controller>) {
    if let Ok(controller) = controller {
        unsafe {
            let _ = controller.Close();
        }
    }
}

struct Deferral(ICoreWebView2Deferral);
impl Drop for Deferral {
    fn drop(&mut self) {
        unsafe {
            let _ = self.0.Complete();
        }
    }
}

const WM_MARKET_COMPLETED: u32 = WM_APP + 1;

enum MarketCompletion {
    Status(&'static str),
    Price {
        page: String,
        league: String,
        identity: PriceIdentity,
        prepare_affixes: bool,
    },
}

struct Window(Rc<WindowState>);
struct WindowState {
    hwnd: Cell<Option<HWND>>,
    shown: Cell<bool>,
    controller: RefCell<Option<ICoreWebView2Controller>>,
    market: RefCell<Weak<Market>>,
    completion: Arc<Mutex<Option<MarketCompletion>>>,
}

impl Window {
    fn new(owner: Option<HWND>, title: impl windows::core::Param<PCWSTR>) -> Result<Self> {
        let style = if owner.is_some() {
            WS_OVERLAPPEDWINDOW
        } else {
            WS_POPUP
        };
        let hwnd = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("STATIC"),
                title,
                style | WS_CLIPCHILDREN,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                880,
                710,
                owner,
                None,
                None,
                None,
            )?
        };
        let state = Rc::new(WindowState {
            hwnd: Cell::new(Some(hwnd)),
            shown: Cell::new(true),
            controller: RefCell::default(),
            market: RefCell::default(),
            completion: Arc::default(),
        });
        let data = Rc::into_raw(state.clone());
        // The subclass keeps one reference until WM_NCDESTROY; all UI calls are on NSH's STA.
        if !unsafe { SetWindowSubclass(hwnd, Some(window_proc), 0, data as usize) }.as_bool() {
            unsafe {
                drop(Rc::from_raw(data));
                let _ = DestroyWindow(hwnd);
            }
            return Err(missing());
        }
        Ok(Self(state))
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        if let Some(hwnd) = self.0.hwnd.get() {
            unsafe {
                let _ = DestroyWindow(hwnd);
            }
        }
    }
}

impl WindowState {
    fn bind(&self, controller: ICoreWebView2Controller) -> Result<()> {
        let result = (|| {
            let hwnd = self.hwnd.get().ok_or_else(missing)?;
            let mut rect = RECT::default();
            unsafe {
                GetClientRect(hwnd, &mut rect)?;
                controller.SetBounds(rect)?;
                controller.SetIsVisible(self.shown.get())
            }
        })();
        if result.is_ok() {
            self.controller.replace(Some(controller));
        } else {
            close_late(Ok(controller));
        }
        result
    }

    fn core(&self) -> Result<ICoreWebView2> {
        let controller = self.controller.borrow().clone().ok_or_else(missing)?;
        unsafe { controller.CoreWebView2() }
    }
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    let data = data as *const WindowState;
    unsafe {
        if msg == WM_MARKET_COMPLETED {
            let state = &*data;
            let result = state
                .completion
                .lock()
                .ok()
                .and_then(|mut result| result.take());
            if let (Some(market), Some(result)) = (state.market.borrow().upgrade(), result) {
                match result {
                    MarketCompletion::Status(state) => market.finish_market(state),
                    MarketCompletion::Price {
                        page,
                        league,
                        identity,
                        prepare_affixes,
                    } => market.finish_price_parse(page, league, identity, prepare_affixes),
                }
            }
            return LRESULT(0);
        }
        if msg == WM_NCDESTROY {
            let state = Rc::from_raw(data);
            state.hwnd.set(None);
            let _ = RemoveWindowSubclass(hwnd, Some(window_proc), id);
            if let Some(controller) = state.controller.take() {
                let _ = controller.Close();
            }
        } else if matches!(msg, WM_SIZE | WM_MOVE | WM_DPICHANGED_AFTERPARENT) {
            let controller = (*data).controller.borrow().clone();
            if let Some(controller) = controller {
                if msg != WM_MOVE {
                    let mut rect = RECT::default();
                    if GetClientRect(hwnd, &mut rect).is_ok() {
                        let _ = controller.SetBounds(rect);
                    }
                }
                let _ = controller.NotifyParentWindowPositionChanged();
            }
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }
}

#[cfg(test)]
mod tests {
    use super::Realm;

    #[test]
    fn official_navigation_is_scoped_to_realm_hosts() {
        let cn = "https://poe.game.qq.com/trade2";
        let global = "https://www.pathofexile.com/trade2";
        assert!(Realm::Cn.allows(cn, None));
        assert!(Realm::Global.allows(global, None));
        assert!(!Realm::Cn.allows(global, None));
        assert!(!Realm::Global.allows(cn, None));
        assert!(!Realm::Cn.allows("https://qq.com.example/trade2", None));
        assert!(!Realm::Global.allows("https://name@www.pathofexile.com/trade2", None));
        assert!(!Realm::Cn.allows("http://localhost:58123/start/cn", None));
        assert!(Realm::Cn.allows("http://localhost:58123/start/cn", Some(58123)));
        assert!(!Realm::Cn.allows("http://127.0.0.1:58123/start/cn", Some(58123)));
        assert!(!Realm::Cn.allows(cn, Some(58123)));
    }
}
