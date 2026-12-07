use std::{
    cell::{Cell, RefCell},
    path::PathBuf,
    rc::{Rc, Weak},
};

use nsh_platform_windows::{ComponentContext, NativeComponent, windows};
use serde_json::{Value, json};
use url::Url;
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, ClearBrowsingDataCompletedHandler,
    CreateCoreWebView2ControllerCompletedHandler, CreateCoreWebView2EnvironmentCompletedHandler,
    DownloadStartingEventHandler, LaunchingExternalUriSchemeEventHandler,
    Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler,
    NavigationStartingEventHandler, NewWindowRequestedEventHandler,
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

use crate::Realm;

const TRADE: &str = include_str!("../../tauri-trade-poc/src/trade_probe.js");
const PROFILE: &str = r#"
    const response = await fetch(new URL('/api/profile', origin), {
        credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
    });
    return response.status === 0 ? '/api/profile：重定向（未跟随）'
        : `/api/profile：HTTP ${response.status} · ${
            (response.headers.get('content-type') || '').includes('application/json') ? 'JSON' : '非 JSON'
        }`;
"#;

pub(crate) struct Environment {
    data: PathBuf,
    waiting: RefCell<Vec<Weak<Market>>>,
    ready: std::cell::OnceCell<Result<ICoreWebView2Environment10>>,
}

impl Environment {
    pub(crate) fn new(data: PathBuf) -> Self {
        Self {
            data,
            waiting: RefCell::default(),
            ready: Default::default(),
        }
    }

    fn request(self: &Rc<Self>, market: &Rc<Market>) {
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

pub(crate) struct Pane(Option<Rc<Market>>);

impl Pane {
    pub(crate) fn new(
        context: ComponentContext,
        realm: Realm,
        environment: &Rc<Environment>,
        smoke: Option<u16>,
        clear_first: bool,
    ) -> Self {
        let window = match Window::new(None, w!("")) {
            Ok(window) => window,
            Err(err) => {
                context.emit("status", json!(format!("无法创建子窗口：{err}")));
                return Self(None);
            }
        };
        let market = Rc::new(Market {
            window,
            popup: RefCell::default(),
            context,
            realm,
            smoke,
            clear_first,
            busy: Cell::new(false),
        });
        environment.request(&market);
        Self(Some(market))
    }
}

impl NativeComponent for Pane {
    fn window(&self) -> Option<HWND> {
        self.0.as_ref()?.window.0.hwnd.get()
    }

    fn set_prop(&mut self, _: &str, _: Option<&Value>) {}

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
    clear_first: bool,
    busy: Cell<bool>,
}

impl Market {
    fn home(&self) -> String {
        match self.smoke {
            Some(port) => format!("http://localhost:{port}/start/{}", self.realm.profile()),
            None => format!("https://{}/trade2", self.realm.host()),
        }
    }

    fn say(&self, text: impl Into<String>) {
        let text = text.into();
        println!("{}: {text}", self.realm.profile());
        self.context.emit("status", json!(text));
    }

    fn start(self: &Rc<Self>, environment: &Result<ICoreWebView2Environment10>) {
        let env = match environment {
            Ok(env) => env.clone(),
            Err(err) => return self.say(format!("WebView2 环境启动失败：{err}")),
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
                market.say(format!("WebView2 初始化失败：{err}"));
            }
        });
        if let Err(err) = result {
            self.say(format!("无法创建持久 profile：{err}"));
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
        unsafe {
            configure(&core, self.realm, self.smoke)?;
            core.add_NewWindowRequested(
                &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    args.SetHandled(true)?;
                    if let Some(market) = weak.upgrade() {
                        if let Err(err) = market.open_popup(&env, &args) {
                            market.say(format!("登录弹窗创建失败：{err}"));
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
        }
        if self.clear_first {
            self.clear(&core)?;
        } else {
            navigate(&core, &self.home())?;
            self.say("WebView2 已就绪；请在官网登录。");
        }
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
            self.say("已拦截不在本区允许范围内的弹窗。");
            return Ok(());
        }
        if self.busy.get()
            || self
                .popup
                .borrow()
                .as_ref()
                .is_some_and(|w| w.0.hwnd.get().is_some())
        {
            self.say("请先完成本区操作或关闭现有登录弹窗。");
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
                    market.say(format!("无法绑定同区登录弹窗：{err}"));
                }
            }
        });
        if result.is_err() {
            self.popup.take();
        }
        result
    }

    fn command(self: &Rc<Self>, command: &str, args: &Value) {
        if self.busy.get() {
            self.say("本区已有操作正在运行。");
            return;
        }
        let Ok(core) = self.window.0.core() else {
            self.say("WebView2 未就绪。");
            return;
        };
        let result = match command {
            "home" => navigate(&core, &self.home()),
            "login" if self.smoke.is_none() => navigate(&core, self.realm.login()),
            "clear" => self.clear(&core),
            "inspect" | "trade" if self.smoke.is_none() => {
                if !self.is_official(&core) {
                    self.say("请先回到本区官方集市，等页面加载后重试。");
                    return;
                }
                let league = args.as_str().unwrap_or_default().trim();
                if league.len() > 512 {
                    self.say("赛季 ID 过长。");
                    return;
                }
                let script = if command == "trade" {
                    format!("const requestedLeague = {};\n{TRADE}", json!(league))
                } else {
                    PROFILE.to_owned()
                };
                self.probe(&core, &script)
            }
            _ => return,
        };
        if let Err(err) = result {
            self.busy.set(false);
            self.say(format!("操作失败：{err}"));
        }
    }

    fn is_official(&self, core: &ICoreWebView2) -> bool {
        source_url(core)
            .ok()
            .and_then(|source| Url::parse(&source).ok())
            .is_some_and(|url| {
                url.scheme() == "https"
                    && url.host_str() == Some(self.realm.host())
                    && url.port().is_none()
            })
    }

    fn probe(self: &Rc<Self>, core: &ICoreWebView2, script: &str) -> Result<()> {
        let origin = json!(format!("https://{}", self.realm.host()));
        let expression = format!(
            "(async () => {{ const origin = {origin}; if (location.origin !== origin) return null; {script} }})()"
        );
        let params = json!({"expression": expression, "awaitPromise": true, "returnByValue": true});
        self.busy.set(true);
        self.say("正在验证…");
        let weak = Rc::downgrade(self);
        unsafe {
            core.CallDevToolsProtocolMethod(
                w!("Runtime.evaluate"),
                &HSTRING::from(params.to_string()),
                &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                    move |status, reply| {
                        if let Some(market) = weak.upgrade() {
                            market.busy.set(false);
                            let data = status
                                .ok()
                                .and_then(|()| serde_json::from_str::<Value>(&reply).ok());
                            let text = data.as_ref().and_then(|v| v["result"]["value"].as_str());
                            market.say(
                                text.filter(|s| s.len() <= 1024)
                                    .unwrap_or("请求失败、超时或页面已切换。"),
                            );
                        }
                        Ok(())
                    },
                )),
            )
        }
    }

    fn clear(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        self.popup.take();
        self.busy.set(true);
        self.say("正在清理本区会话…");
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
                        market.busy.set(false);
                        market.say(format!("未能离开旧页面或清理本区：{err}"));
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
                        market.busy.set(false);
                        match status
                            .and_then(|()| navigate(&market.window.0.core()?, &market.home()))
                        {
                            Ok(()) => market.say("已清理本区会话。"),
                            Err(err) => market.say(format!("本区清理或返回集市失败：{err}")),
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
        let settings = core.Settings()?;
        settings.SetAreHostObjectsAllowed(false)?;
        settings.SetIsWebMessageEnabled(false)?;
        settings.SetAreDevToolsEnabled(false)?;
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

struct Window(Rc<WindowState>);
struct WindowState {
    hwnd: Cell<Option<HWND>>,
    controller: RefCell<Option<ICoreWebView2Controller>>,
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
            controller: RefCell::default(),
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
                controller.SetIsVisible(true)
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
        if msg == WM_NCDESTROY {
            let state = Rc::from_raw(data);
            state.hwnd.set(None);
            let _ = RemoveWindowSubclass(hwnd, Some(window_proc), id);
            if let Some(controller) = state.controller.take() {
                let _ = controller.Close();
            }
        } else if msg == WM_SIZE || msg == WM_MOVE {
            let controller = (*data).controller.borrow().clone();
            if let Some(controller) = controller {
                if msg == WM_SIZE {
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
