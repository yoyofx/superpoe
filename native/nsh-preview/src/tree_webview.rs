use std::{
    cell::{Cell, OnceCell, RefCell},
    path::PathBuf,
    rc::{Rc, Weak},
};

use crate::tree_bridge::{ActionDisposition, MAX_ACTION_BYTES, check_action};
use nsh_platform_windows::{ComponentContext, NativeComponent, windows};
use serde_json::{Value, json};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, CreateCoreWebView2ControllerCompletedHandler,
    CreateCoreWebView2EnvironmentCompletedHandler, DownloadStartingEventHandler,
    LaunchingExternalUriSchemeEventHandler, Microsoft::Web::WebView2::Win32::*,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
    NewWindowRequestedEventHandler, WebMessageReceivedEventHandler, take_pwstr,
};
use windows::{
    Win32::{
        Foundation::{E_FAIL, HWND, LPARAM, LRESULT, RECT, WPARAM},
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    },
    core::{Error, HSTRING, Interface, PCWSTR, PWSTR, Result, w},
};

const PAGE: &str = "https://tree.superpoe.local/index.html";

const DPI_SMOKE_INPUT: u32 = WM_APP + 0x53;

pub struct Environment {
    resources: PathBuf,
    profile: PathBuf,
    environment: OnceCell<Result<ICoreWebView2Environment>>,
    waiting: RefCell<Vec<Weak<Surface>>>,
    starting: Cell<bool>,
    diagnose_viewport: bool,
}

impl Environment {
    pub fn new(resources: PathBuf, profile: PathBuf) -> Rc<Self> {
        Rc::new(Self {
            resources,
            profile,
            environment: OnceCell::new(),
            waiting: RefCell::new(Vec::new()),
            starting: Cell::new(false),
            diagnose_viewport: std::env::var_os("SUPERPOE_NSH_TREE_DPI_SMOKE")
                .is_some_and(|value| value == "1"),
        })
    }

    fn request(self: &Rc<Self>, surface: &Rc<Surface>) {
        if let Some(environment) = self.environment.get() {
            surface.start(environment);
            return;
        }
        self.waiting.borrow_mut().push(Rc::downgrade(surface));
        if self.starting.replace(true) {
            return;
        }
        let this = self.clone();
        let profile = HSTRING::from(self.profile.as_os_str());
        let start = unsafe {
            CreateCoreWebView2EnvironmentWithOptions(
                PCWSTR::null(),
                &profile,
                None,
                &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(
                    move |status, environment| {
                        this.finish(status.and_then(|()| environment.ok_or_else(missing)));
                        Ok(())
                    },
                )),
            )
        };
        if let Err(error) = start {
            self.finish(Err(error));
        }
    }

    fn finish(&self, result: Result<ICoreWebView2Environment>) {
        let environment = self.environment.get_or_init(|| {
            result.and_then(|environment| {
                let mut folder = PWSTR::null();
                unsafe {
                    environment
                        .cast::<ICoreWebView2Environment7>()?
                        .UserDataFolder(&mut folder)?;
                }
                let actual = PathBuf::from(take_pwstr(folder));
                if actual != self.profile
                    && !actual.canonicalize().is_ok_and(|actual| {
                        self.profile
                            .canonicalize()
                            .is_ok_and(|expected| expected == actual)
                    })
                {
                    return Err(Error::new(
                        E_FAIL,
                        "WebView2 did not use the isolated tree profile",
                    ));
                }
                Ok(environment)
            })
        });
        for surface in self
            .waiting
            .take()
            .into_iter()
            .filter_map(|surface| surface.upgrade())
        {
            surface.start(environment);
        }
    }
}

pub struct Pane(Option<Rc<Surface>>);

impl Pane {
    pub fn new(context: ComponentContext, environment: Rc<Environment>) -> Self {
        match Surface::new(context.clone(), environment.clone()) {
            Ok(surface) => {
                environment.request(&surface);
                Self(Some(surface))
            }
            Err(error) => {
                context.emit(
                    "status",
                    json!(format!("Could not create passive tree view: {error}")),
                );
                Self(None)
            }
        }
    }
}

impl NativeComponent for Pane {
    fn window(&self) -> Option<HWND> {
        self.0.as_ref()?.hwnd.get()
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        if name == "snapshot"
            && let Some(surface) = &self.0
        {
            let mut snapshot = value.cloned();
            if surface.environment.diagnose_viewport
                && let Some(Value::Object(fields)) = &mut snapshot
            {
                fields.insert("diagnoseViewport".into(), json!(true));
            }
            surface.snapshot.replace(snapshot);
            surface.send_snapshot();
        }
    }
}

impl Drop for Pane {
    fn drop(&mut self) {
        if let Some(hwnd) = self.0.as_ref().and_then(|surface| surface.hwnd.get()) {
            unsafe {
                let _ = DestroyWindow(hwnd);
            }
        }
    }
}

struct Surface {
    context: ComponentContext,
    environment: Rc<Environment>,
    hwnd: Cell<Option<HWND>>,
    controller: RefCell<Option<ICoreWebView2Controller>>,
    snapshot: RefCell<Option<Value>>,
    ready: Cell<bool>,
}

fn missing() -> Error {
    Error::from_hresult(E_FAIL)
}

impl Surface {
    fn new(context: ComponentContext, environment: Rc<Environment>) -> Result<Rc<Self>> {
        let hwnd = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("STATIC"),
                w!(""),
                WS_POPUP | WS_CLIPCHILDREN,
                0,
                0,
                1,
                1,
                None,
                None,
                None,
                None,
            )?
        };
        let surface = Rc::new(Self {
            context,
            environment,
            hwnd: Cell::new(Some(hwnd)),
            controller: RefCell::new(None),
            snapshot: RefCell::new(None),
            ready: Cell::new(false),
        });
        let owned = Rc::into_raw(surface.clone());
        if !unsafe { SetWindowSubclass(hwnd, Some(window_proc), 0, owned as usize) }.as_bool() {
            unsafe {
                drop(Rc::from_raw(owned));
                let _ = DestroyWindow(hwnd);
            }
            return Err(missing());
        }
        Ok(surface)
    }

    fn start(self: &Rc<Self>, environment: &Result<ICoreWebView2Environment>) {
        let Some(hwnd) = self.hwnd.get() else {
            return;
        };
        let environment = match environment {
            Ok(environment) => environment,
            Err(error) => {
                self.error(error);
                return;
            }
        };
        let weak = Rc::downgrade(self);
        let started = unsafe {
            environment.CreateCoreWebView2Controller(
                hwnd,
                &CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                    move |status, controller| {
                        if let Some(surface) = weak
                            .upgrade()
                            .filter(|surface| surface.hwnd.get().is_some())
                        {
                            let result = status
                                .and_then(|()| controller.ok_or_else(missing))
                                .and_then(|controller| surface.attach(controller));
                            if let Err(error) = result {
                                surface.error(&error);
                            }
                        } else if let Some(controller) = controller {
                            let _ = controller.Close();
                        }
                        Ok(())
                    },
                )),
            )
        };
        if let Err(error) = started {
            self.error(&error);
        }
    }

    fn error(&self, error: &Error) {
        self.context.emit(
            "status",
            json!(format!("Passive tree WebView2 unavailable: {error}")),
        );
    }

    fn attach(self: &Rc<Self>, controller: ICoreWebView2Controller) -> Result<()> {
        let setup = (|| {
            let hwnd = self.hwnd.get().ok_or_else(missing)?;
            let core = unsafe { controller.CoreWebView2()? };
            self.configure(&core)?;
            let mut rect = RECT::default();
            unsafe {
                GetClientRect(hwnd, &mut rect)?;
                controller.SetBounds(rect)?;
                controller.SetIsVisible(true)?;
            }
            self.controller.replace(Some(controller.clone()));
            self.context.redraw();
            unsafe { core.Navigate(&HSTRING::from(PAGE)) }
        })();
        if setup.is_err() {
            self.controller.take();
            unsafe {
                let _ = controller.Close();
            }
        }
        setup
    }

    fn configure(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        let folder = HSTRING::from(self.environment.resources.as_os_str());
        let weak = Rc::downgrade(self);
        let navigation = weak.clone();
        unsafe {
            let settings = core.Settings()?;
            settings.SetAreHostObjectsAllowed(false)?;
            settings.SetIsWebMessageEnabled(true)?;
            settings.SetAreDevToolsEnabled(false)?;
            settings.SetAreDefaultContextMenusEnabled(false)?;
            core.cast::<ICoreWebView2_3>()?
                .SetVirtualHostNameToFolderMapping(
                    w!("tree.superpoe.local"),
                    &folder,
                    COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY,
                )?;
            core.add_NavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        let mut uri = PWSTR::null();
                        args.Uri(&mut uri)?;
                        if take_pwstr(uri) != PAGE {
                            args.SetCancel(true)?;
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
            core.add_FrameNavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
            core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                    if let (Some(surface), Some(args)) = (navigation.upgrade(), args) {
                        let mut success = windows::core::BOOL::default();
                        args.IsSuccess(&mut success)?;
                        if !success.as_bool() {
                            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                            args.WebErrorStatus(&mut status)?;
                            surface.context.emit(
                                "status",
                                json!(format!(
                                    "Passive tree document could not load ({})",
                                    status.0
                                )),
                            );
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
            core.add_NewWindowRequested(
                &NewWindowRequestedEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetHandled(true)?;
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
            core.add_WebMessageReceived(
                &WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                    let (Some(surface), Some(args)) = (weak.upgrade(), args) else {
                        return Ok(());
                    };
                    let mut source = PWSTR::null();
                    args.Source(&mut source)?;
                    if take_pwstr(source) != PAGE {
                        return Ok(());
                    }
                    let mut message = PWSTR::null();
                    args.WebMessageAsJson(&mut message)?;
                    surface.receive(&take_pwstr(message));
                    Ok(())
                })),
                &mut 0,
            )?;
        }
        Ok(())
    }

    fn receive(&self, text: &str) {
        if self.hwnd.get().is_none() || text.len() > MAX_ACTION_BYTES {
            return;
        }
        let Ok(action) = serde_json::from_str::<Value>(text) else {
            return;
        };
        if action == json!({"type": "tree.ready"}) {
            self.ready.set(true);
            self.send_snapshot();
            return;
        }
        if !self.ready.get() {
            return;
        }
        let disposition = self
            .snapshot
            .borrow()
            .as_ref()
            .map(|snapshot| check_action(snapshot, &action));
        match disposition {
            Some(ActionDisposition::Current) if action["type"] == "tree.rendered" => {
                if self.environment.diagnose_viewport && action.get("allocation").is_some() {
                    eprintln!("NSH tree drawn {action}");
                }
                self.context.emit("status", json!(PAGE));
                self.context.emit("action", action);
            }
            Some(ActionDisposition::Current) if action["type"] == "tree.viewport" => {
                eprintln!("NSH tree viewport {action}");
            }
            Some(ActionDisposition::Current) => {
                if self.environment.diagnose_viewport && action["type"] == "tree.select" {
                    eprintln!("NSH tree selection {action}");
                }
                self.context.emit("action", action);
            }
            Some(ActionDisposition::Stale) => self.send_snapshot(),
            _ => {}
        }
    }

    fn send_snapshot(&self) {
        if !self.ready.get() {
            return;
        }
        if let (Some(controller), Some(snapshot)) = (
            self.controller.borrow().as_ref(),
            self.snapshot.borrow().as_ref(),
        ) {
            unsafe {
                if let Ok(core) = controller.CoreWebView2() {
                    let _ = core.PostWebMessageAsJson(&HSTRING::from(snapshot.to_string()));
                }
            }
        }
    }

    // The locked Windows desktop cannot deliver pointer input. In smoke mode
    // only, feed a client pixel into the actual WebView2 input dispatcher.
    fn dpi_smoke_input(&self, command: usize, point: LPARAM) -> Result<()> {
        if !self.environment.diagnose_viewport {
            return Ok(());
        }
        let controller = self.controller.borrow();
        let controller = controller.as_ref().ok_or_else(missing)?;
        let hwnd = self.hwnd.get().ok_or_else(missing)?;
        let (px, py) = (point.0 as u16 as i32, (point.0 >> 16) as u16 as i32);
        let mut rect = RECT::default();
        let mut scale = 0.0;
        unsafe {
            GetClientRect(hwnd, &mut rect)?;
            controller
                .cast::<ICoreWebView2Controller3>()?
                .RasterizationScale(&mut scale)?;
        }
        if px >= rect.right || py >= rect.bottom || scale <= 0.0 {
            return Ok(());
        }
        let events = match command {
            1 => &["mouseMoved"][..],
            2 => &["mousePressed", "mouseReleased"],
            3 => &["mouseWheel"],
            _ => return Ok(()),
        };
        let core = unsafe { controller.CoreWebView2()? };
        for &kind in events {
            let mut args =
                json!({"type":kind, "x":f64::from(px) / scale, "y":f64::from(py) / scale});
            if command == 2 {
                args["button"] = json!("left");
                args["clickCount"] = json!(1);
            } else if command == 3 {
                args["deltaX"] = json!(0);
                args["deltaY"] = json!(-120);
            }
            unsafe {
                core.CallDevToolsProtocolMethod(
                    w!("Input.dispatchMouseEvent"),
                    &HSTRING::from(args.to_string()),
                    &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|result, _| {
                        if let Err(error) = result {
                            eprintln!("NSH tree input: {error}");
                        }
                        Ok(())
                    })),
                )?;
            }
        }
        Ok(())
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
    unsafe {
        let ptr = data as *const Surface;
        match msg {
            DPI_SMOKE_INPUT if (&*ptr).environment.diagnose_viewport => {
                if let Err(error) = (&*ptr).dpi_smoke_input(wp.0, lp) {
                    eprintln!("NSH tree input: {error}");
                }
                return LRESULT(0);
            }
            WM_NCDESTROY => {
                let surface = Rc::from_raw(ptr);
                surface.hwnd.set(None);
                let _ = RemoveWindowSubclass(hwnd, Some(window_proc), id);
                if let Some(controller) = surface.controller.take() {
                    let _ = controller.Close();
                }
            }
            WM_SIZE | WM_MOVE | WM_DPICHANGED_AFTERPARENT => {
                let controller = (*ptr).controller.borrow().clone();
                if let Some(controller) = controller {
                    let mut rect = RECT::default();
                    if GetClientRect(hwnd, &mut rect).is_ok() {
                        let _ = controller.SetBounds(rect);
                    }
                    let _ = controller.NotifyParentWindowPositionChanged();
                }
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }
}
