//! Persistent realm controllers adapted from the Windows NSH trade PoC.

use std::{
    cell::{Cell, RefCell},
    path::PathBuf,
    rc::{Rc, Weak},
    sync::{Arc, Mutex},
};

pub use crate::market_realm::Realm;
use crate::market_search::{Capture, Routes, SearchStore};
use crate::{
    LuaRuntime,
    market_favorites::EquipmentRepository,
    price_check::{PriceCheck, PriceIdentity, PriceQueryFilters},
};
use nsh_platform_windows::{ComponentContext, NativeComponent, windows};
use serde_json::{Value, json};
use url::Url;

mod cards;
mod favorites;
mod live;
mod navigation;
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
        Graphics::Gdi::{GetWindowRgnBox, SIMPLEREGION, SetWindowRgn},
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    },
    core::{BOOL, Error, HSTRING, Interface, PCWSTR, PWSTR, Result, w},
};

pub struct Environment {
    data: PathBuf,
    searches: Arc<SearchStore>,
    live_targets: Arc<crate::live_targets::LiveTargetStore>,
    equipment: Arc<EquipmentRepository>,
    price_check: Arc<PriceCheck>,
    waiting: RefCell<Vec<Weak<Market>>>,
    ready: RefCell<Option<ICoreWebView2Environment10>>,
    creating: Cell<bool>,
}

impl Environment {
    pub fn new(
        data: PathBuf,
        searches: Arc<SearchStore>,
        live_targets: Arc<crate::live_targets::LiveTargetStore>,
        equipment: Arc<EquipmentRepository>,
        repo: PathBuf,
        runtime: LuaRuntime,
    ) -> Self {
        Self {
            data,
            live_targets,
            searches,
            equipment,
            price_check: Arc::new(PriceCheck::new(repo, runtime)),
            waiting: RefCell::default(),
            ready: Default::default(),
            creating: Cell::new(false),
        }
    }

    fn request(self: &Rc<Self>, market: &Rc<Market>) {
        if !market.initializing.start() {
            return;
        }
        market.say("recovering");
        if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some() {
            market.initializing.finish();
            market.say("unavailable");
            return;
        }
        let cached = self.ready.borrow().clone();
        if let Some(environment) = cached {
            market.start(&Ok(environment));
            return;
        }
        self.waiting.borrow_mut().push(Rc::downgrade(market));
        if self.creating.replace(true) {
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
        self.creating.set(false);
        let environment = result.and_then(|env| {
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
        });
        if let Ok(env) = &environment {
            self.ready.replace(Some(env.clone()));
        }
        for market in self
            .waiting
            .take()
            .into_iter()
            .filter_map(|market| market.upgrade())
        {
            market.start(&environment);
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
            environment: environment.clone(),
            popup: RefCell::default(),
            context,
            realm,
            smoke,
            busy: Cell::new(false),
            form_busy: Cell::new(false),
            document_epoch: Cell::new(0),
            navigation: Cell::default(),
            external_evidence: smoke.map(|_| environment.data.join("external-link.txt")),
            ready: Cell::new(false),
            initializing: AttemptFlag::default(),
            controller_epoch: Cell::new(0),
            routes: Routes::new(realm, smoke),
            filter_submission: Cell::new(None),
            capture: RefCell::default(),
            searches: environment.searches.clone(),
            live_targets: environment.live_targets.clone(),
            live: RefCell::default(),
            equipment: environment.equipment.clone(),
            price_check: environment.price_check.clone(),
            listing_selection: RefCell::default(),
            card_target: RefCell::default(),
            card_context: Cell::default(),
            affix_labels: RefCell::new(json!({"prefix":"Prefix", "suffix":"Suffix", "idle":"Save listing to equipment library"})),
            affix_draft: RefCell::default(),
            price_listings: RefCell::default(),
            price_epoch: Cell::default(),
            trade_active: Cell::default(),
            find_better: RefCell::default(),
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
        if let ("affixLabels", Some(market), Some(labels)) = (name, &self.0, value) {
            market.set_affix_labels(labels);
        }
        if let ("tradeActive", Some(market), Some(active)) =
            (name, &self.0, value.and_then(Value::as_bool))
        {
            if market.trade_active.replace(active) && !active {
                market.clear_price_listings();
                market.affix_draft.take();
                market.find_better.borrow_mut().clear();
            }
        }
        if let ("shown", Some(market), Some(shown)) =
            (name, &self.0, value.and_then(Value::as_bool))
        {
            if market.window.0.shown.replace(shown) && !shown {
                market
                    .document_epoch
                    .set(market.document_epoch.get().wrapping_add(1));
            }
            if !shown && !market.trade_active.get() {
                market.clear_price_listings();
                market.find_better.borrow_mut().clear();
            }
            if let Some(controller) = market.window.0.controller.borrow().as_ref() {
                let _ = unsafe { controller.SetIsVisible(shown) };
            }
            if shown && market.ready.get() {
                market.say("ready");
                if let Ok(core) = market.window.0.core() {
                    market.publish_navigation(&core);
                }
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
    environment: Rc<Environment>,
    popup: RefCell<Option<Window>>,
    context: ComponentContext,
    realm: Realm,
    smoke: Option<u16>,
    busy: Cell<bool>,
    form_busy: Cell<bool>,
    document_epoch: Cell<u64>,
    navigation: Cell<navigation::NavigationState>,
    external_evidence: Option<PathBuf>,
    ready: Cell<bool>,
    initializing: AttemptFlag,
    controller_epoch: Cell<u64>,
    routes: Routes,
    filter_submission: Cell<Option<std::time::Instant>>,
    capture: RefCell<Capture>,
    searches: Arc<SearchStore>,
    live_targets: Arc<crate::live_targets::LiveTargetStore>,
    live: RefCell<crate::market_live::Sessions>,
    equipment: Arc<EquipmentRepository>,
    price_check: Arc<PriceCheck>,
    listing_selection: RefCell<Option<favorites::Selection>>,
    card_target: RefCell<Option<cards::CardTarget>>,
    card_context: Cell<Option<u64>>,
    affix_labels: RefCell<Value>,
    affix_draft: RefCell<Option<crate::price_check::AffixDraft>>,
    price_listings: RefCell<Option<crate::price_check::PriceListingBatch>>,
    price_epoch: Cell<u64>,
    trade_active: Cell<bool>,
    find_better: RefCell<crate::find_better::Paging>,
}

#[derive(Clone, Copy)]
enum ClearMode {
    All,
    KeepCookies,
}

#[derive(Default)]
struct AttemptFlag(Cell<bool>);

impl AttemptFlag {
    fn start(&self) -> bool {
        !self.0.replace(true)
    }

    fn finish(&self) {
        self.0.set(false);
    }

    fn in_progress(&self) -> bool {
        self.0.get()
    }
}

impl ClearMode {
    fn started(self) -> &'static str {
        match self {
            Self::All => "clearing",
            Self::KeepCookies => "resetting",
        }
    }

    fn completed(self) -> &'static str {
        match self {
            Self::All => "cleared",
            Self::KeepCookies => "reset-complete",
        }
    }

    fn failed(self) -> &'static str {
        match self {
            Self::All => "clear-failed",
            Self::KeepCookies => "reset-failed",
        }
    }

    fn cookie_preserving_kinds() -> COREWEBVIEW2_BROWSING_DATA_KINDS {
        COREWEBVIEW2_BROWSING_DATA_KINDS(
            COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_DOM_STORAGE.0
                | COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE.0,
        )
    }
}

#[derive(Default)]
struct ResetNavigation {
    id: Option<u64>,
}

impl ResetNavigation {
    fn started(&mut self, id: u64, uri: &str) {
        if self.id.is_none() && uri == "about:blank" {
            self.id = Some(id);
        }
    }

    fn completed(&self, id: u64) -> bool {
        self.id == Some(id)
    }
}

impl Market {
    fn home(&self) -> String {
        match self.smoke {
            Some(port) => format!("http://localhost:{port}/start/{}", self.realm.profile()),
            None => format!("https://{}/trade2", self.realm.host()),
        }
    }

    fn is_busy(&self) -> bool {
        self.busy.get() || self.form_busy.get() || self.initializing.in_progress()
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
            Err(err) => {
                self.initializing.finish();
                return self.error("unavailable", err);
            }
        };
        let Some(hwnd) = self.window.0.hwnd.get() else {
            return;
        };
        let weak = Rc::downgrade(self);
        let env_for_popup = env.clone();
        let epoch = self.controller_epoch.get();
        let result = create_controller(&env, hwnd, self.realm, move |controller| {
            let Some(market) = weak.upgrade() else {
                close_late(controller);
                return;
            };
            if market.controller_epoch.get() != epoch {
                close_late(controller);
                return;
            }
            let result = controller.and_then(|controller| market.attach(controller, env_for_popup));
            market.initializing.finish();
            if market.controller_epoch.get() != epoch {
                market.ready.set(false);
                market.say("browser-failed");
                return;
            }
            if let Err(err) = result {
                if let Some(controller) = market.window.0.controller.take() {
                    close_late(Ok(controller));
                }
                market.error("unavailable", &err);
            } else {
                market.say("ready");
            }
        });
        if let Err(err) = result {
            self.initializing.finish();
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
        self.navigation.set(navigation::NavigationState::default());
        let weak = Rc::downgrade(self);
        let listing_owner = weak.clone();
        let epoch = self.controller_epoch.get();
        unsafe {
            configure(&core, self.realm, self.smoke)?;
            self.observe_navigation(&core)?;
            core.add_SourceChanged(
                &SourceChangedEventHandler::create(Box::new(move |core, args| {
                    if let Some(market) = listing_owner.upgrade() {
                        if market.controller_epoch.get() != epoch {
                            return Ok(());
                        }
                        if let Some(core) = core {
                            market.publish_navigation(&core);
                            market.stop_live(&core, "paused");
                        }
                        market.reset_listing_selection();
                        market.affix_draft.take();
                        market.clear_price_listings();
                        market.find_better.borrow_mut().clear();
                        let mut new_document = BOOL::default();
                        if let Some(args) = args {
                            args.IsNewDocument(&mut new_document)?;
                        }
                        if new_document.as_bool() {
                            market
                                .document_epoch
                                .set(market.document_epoch.get().wrapping_add(1));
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
        self.publish_navigation(&core);
        self.say("ready");
        self.read_live();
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
        if command == "clear-price-listings" {
            self.clear_price_listings();
            return;
        }
        if command == "clear-find-better" {
            self.find_better.borrow_mut().clear();
            return;
        }
        if command == "recover-browser" && args.is_null() {
            self.recover_browser();
            return;
        }
        let filter_action = command == "official-filter" && args["command"]["action"] != "poll";
        if !self.ready.get() {
            if filter_action {
                self.say("filter-unavailable");
            }
            return;
        }
        let Ok(core) = self.window.0.core() else {
            if filter_action {
                self.say("filter-unavailable");
            }
            return;
        };
        if args.is_null() {
            match command {
                "live-read" => return self.read_live(),
                "live-poll" => return self.poll_live(&core),
                "navigation-poll" => return self.poll_navigation(&core),
                _ => {}
            }
        }
        if command == "live-stop" {
            return self.pause_live(&core, args);
        }
        if self.is_busy() {
            if filter_action {
                self.say("filter-rejected");
            }
            return;
        }
        match command {
            "monitor-filter" if args.is_null() => return self.monitor_filter(&core),
            "live-create" => return self.create_live_target(args),
            "live-set-priority" => return self.set_live_priority(args),
            "live-complete" => return self.complete_live(&core, args),
            "live-delete" => return self.delete_live(&core, args),
            "live-sync" => return self.sync_live(&core, args),
            "visit-live-opportunity" => return self.visit_live_opportunity(&core, args),
            "live-start" => return self.start_live(&core, args),
            "official-filter" => return self.official_filter(&core, args),
            "restore-search" => return self.restore_search(&core, args, false),
            "refresh-search-code" if !args.is_null() => {
                return self.restore_search(&core, args, true);
            }
            "replace-search" if !args.is_null() => return self.save_search(&core, Some(args)),
            "focus-listing" => return self.focus_listing(&core, args),
            "favorite-listing" => return self.favorite_listing(&core, args),
            "favorite-price-listing" => return self.favorite_price_listing(&core, args),
            "open-price-listing" => return self.open_price_listing(&core, args),
            "visit-price-listing" => return self.visit_price_listing(&core, args),
            "open-favorite-source" => return self.open_favorite_source(&core, args),
            "favorite-deleted" => return self.reset_deleted_card(&core, args),
            "price-draft-from-favorite" => return self.price_draft_from_favorite(args),
            "price-leagues" if args.is_null() => return self.price_leagues(&core),
            "price-page" => return self.price_page(&core, args),
            "price-check" => return self.start_price_check(&core, args, false),
            "find-better-search" => return self.find_better_search(&core, args),
            "find-better-next" => return self.find_better_next(&core, args),
            "find-better-visit" => return self.visit_find_better_listing(&core, args),
            "find-better-favorite" => return self.favorite_find_better_listing(&core, args),
            "find-better-open" => return self.open_find_better_listing(&core, args),
            "prepare-price-affixes" => return self.start_price_check(&core, args, true),
            "submit-price-affixes" => return self.submit_price_affixes(&core, args),
            _ => {}
        }
        if !args.is_null() {
            return;
        }
        let result = match command {
            "back" | "forward" | "stop" | "open-external" => self.navigate_toolbar(&core, command),
            "home" => navigate(&core, &self.home()),
            "login" if self.smoke.is_none() => navigate(&core, self.realm.login()),
            "reload" => {
                self.reset_listing_selection();
                unsafe { core.Reload() }
            }
            "clear-cache" => self.clear_cache(&core),
            "reset-browser" => self.clear(&core, ClearMode::KeepCookies),
            "clear" => self.clear(&core, ClearMode::All),
            "save-search" => return self.save_search(&core, None),
            "save-search-code" => return self.save_search_code(&core),
            "list-searches" => return self.list_searches(),
            "read-listings" => return self.read_listings(&core),
            "list-favorites" => return self.list_favorites(),
            _ => return,
        };
        if let Err(err) = result {
            self.set_busy(false);
            self.error(
                if command == "clear-cache" {
                    "cache-clear-failed"
                } else if command == "reset-browser" {
                    "reset-failed"
                } else if command == "clear" {
                    "clear-failed"
                } else if command == "open-external" {
                    "external-failed"
                } else {
                    "navigation-failed"
                },
                &err,
            );
        }
    }

    fn recover_browser(self: &Rc<Self>) {
        if !self.window.0.shown.get() || self.is_busy() {
            return;
        }
        self.controller_epoch
            .set(self.controller_epoch.get().wrapping_add(1));
        self.document_epoch
            .set(self.document_epoch.get().wrapping_add(1));
        self.ready.set(false);
        if let Ok(core) = self.window.0.core() {
            self.stop_live(&core, "paused");
        }
        self.capture.replace(Capture::default());
        self.clear_price_listings();
        self.find_better.borrow_mut().clear();
        self.affix_draft.take();
        self.reset_listing_selection();
        self.popup.take();
        if let Some(controller) = self.window.0.controller.take() {
            close_late(Ok(controller));
        }
        self.environment.request(self);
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

    fn clear_cache(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        let profile = unsafe {
            core.cast::<ICoreWebView2_13>()?
                .Profile()?
                .cast::<ICoreWebView2Profile2>()?
        };
        self.set_busy(true);
        self.say("cache-clearing");
        let weak = Rc::downgrade(self);
        let view = core.clone();
        let epoch = self.controller_epoch.get();
        unsafe {
            profile.ClearBrowsingData(
                COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
                &ClearBrowsingDataCompletedHandler::create(Box::new(move |status| {
                    if let Some(market) = weak.upgrade() {
                        if market.controller_epoch.get() != epoch {
                            return Ok(());
                        }
                        market.set_busy(false);
                        match status.and_then(|()| view.Reload()) {
                            Ok(()) => market.say("cache-cleared"),
                            Err(err) => market.error("cache-clear-failed", &err),
                        }
                    }
                    Ok(())
                })),
            )
        }
    }

    fn clear(self: &Rc<Self>, core: &ICoreWebView2, mode: ClearMode) -> Result<()> {
        self.stop_live(core, "paused");
        self.capture.replace(Capture::default());
        self.popup.take();
        self.set_busy(true);
        self.say(mode.started());
        if source_url(core)? == "about:blank" {
            return self.clear_blank(core, mode);
        }
        let starting_token = Rc::new(Cell::new(0));
        let completed_token = Rc::new(Cell::new(0));
        let starting_listener = starting_token.clone();
        let completed_listener = completed_token.clone();
        let blank_navigation = Rc::new(RefCell::new(ResetNavigation::default()));
        let starting_navigation = blank_navigation.clone();
        let epoch = self.controller_epoch.get();
        let weak = Rc::downgrade(self);
        // Leave the old document before clearing so it cannot re-seed storage.
        let mut starting_registered = 0;
        let mut completed_registered = 0;
        unsafe {
            core.add_NavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    let uri = take_pwstr(uri);
                    let mut id = 0;
                    args.NavigationId(&mut id)?;
                    starting_navigation.borrow_mut().started(id, &uri);
                    Ok(())
                })),
                &mut starting_registered,
            )?;
            let registered = core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                    let (Some(core), Some(args), Some(market)) = (sender, args, weak.upgrade())
                    else {
                        return Ok(());
                    };
                    let mut id = 0;
                    args.NavigationId(&mut id)?;
                    if !blank_navigation.borrow().completed(id)
                        || market.controller_epoch.get() != epoch
                    {
                        return Ok(());
                    }
                    let _ = core.remove_NavigationStarting(starting_listener.get());
                    let _ = core.remove_NavigationCompleted(completed_listener.get());
                    let mut success = BOOL::default();
                    let result = args.IsSuccess(&mut success).and_then(|()| {
                        if !success.as_bool() || source_url(&core)? != "about:blank" {
                            return Err(missing());
                        }
                        market.clear_blank(&core, mode)
                    });
                    if let Err(err) = result {
                        market.set_busy(false);
                        market.error(mode.failed(), &err);
                    }
                    Ok(())
                })),
                &mut completed_registered,
            );
            if let Err(error) = registered {
                let _ = core.remove_NavigationStarting(starting_registered);
                return Err(error);
            }
        }
        starting_token.set(starting_registered);
        completed_token.set(completed_registered);
        let result = navigate(core, "about:blank");
        if result.is_err() {
            unsafe {
                let _ = core.remove_NavigationStarting(starting_registered);
                let _ = core.remove_NavigationCompleted(completed_registered);
            }
        }
        result
    }

    fn clear_blank(self: &Rc<Self>, core: &ICoreWebView2, mode: ClearMode) -> Result<()> {
        let profile = unsafe {
            core.cast::<ICoreWebView2_13>()?
                .Profile()?
                .cast::<ICoreWebView2Profile2>()?
        };
        let weak = Rc::downgrade(self);
        let epoch = self.controller_epoch.get();
        let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |status| {
            if let Some(market) = weak.upgrade() {
                if market.controller_epoch.get() != epoch {
                    return Ok(());
                }
                market.set_busy(false);
                match status.and_then(|()| navigate(&market.window.0.core()?, &market.home())) {
                    Ok(()) => market.say(mode.completed()),
                    Err(err) => market.error(mode.failed(), &err),
                }
            }
            Ok(())
        }));
        unsafe {
            match mode {
                ClearMode::All => profile.ClearBrowsingDataAll(&handler),
                ClearMode::KeepCookies => {
                    profile.ClearBrowsingData(ClearMode::cookie_preserving_kinds(), &handler)
                }
            }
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
        epoch: u64,
        page: String,
        league: String,
        identity: PriceIdentity,
        criteria: PriceQueryFilters,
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

// NSH 0.7.2 clips native children against the initial surface size even when
// the app window grows. The market pane fills its own rectangular slot (no
// scrolling ancestors); Windows already clips it to the actual parent client.
fn restore_market_region(hwnd: HWND) {
    let mut clip = RECT::default();
    let mut client = RECT::default();
    unsafe {
        // Leave login popups and non-rectangular/offset clips alone. Clearing
        // the region sends another WM_WINDOWPOSCHANGED, now with no region.
        if GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_CHILD.0 != 0
            && GetWindowRgnBox(hwnd, &mut clip) == SIMPLEREGION
            && clip.left == 0
            && clip.top == 0
            && GetClientRect(hwnd, &mut client).is_ok()
            && (clip.right < client.right || clip.bottom < client.bottom)
        {
            SetWindowRgn(hwnd, None, true);
        }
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
                        epoch,
                        page,
                        league,
                        identity,
                        criteria,
                        prepare_affixes,
                    } => {
                        if market.price_epoch.get() == epoch {
                            market.finish_price_parse(
                                page,
                                league,
                                identity,
                                criteria,
                                prepare_affixes,
                            )
                        } else {
                            market.finish_market("price-page")
                        }
                    }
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
        } else if msg == WM_WINDOWPOSCHANGED {
            restore_market_region(hwnd);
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
