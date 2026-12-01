//! Native, isolated WKWebView for the local passive tree canvas.
#![allow(non_snake_case)] // Delegate method names come from the generated Objective-C protocols.
use crate::{
    tree_bridge::{ActionDisposition, MAX_ACTION_BYTES, check_action},
    tree_resources::{PAGE, SCHEME, read_resource},
};
use block2::DynBlock;
use nsh_platform_macos::{
    ComponentContext, NativeComponent,
    objc2::{
        AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
        rc::Retained, runtime::ProtocolObject,
    },
    objc2_app_kit::NSView,
    objc2_foundation::{
        NSData, NSDictionary, NSError, NSHTTPURLResponse, NSObject, NSObjectProtocol, NSRect,
        NSString, NSURL, NSURLRequest,
    },
};
use objc2_web_kit::*;
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    path::{Path, PathBuf},
    ptr,
};

const MESSAGE_NAME: &str = "superpoeTree";

struct State {
    context: ComponentContext,
    resources: Option<PathBuf>,
    view: Cell<*const WKWebView>,
    snapshot: RefCell<Option<Value>>,
    ready: Cell<bool>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "SuperPoE2PassiveTreeDelegate"]
    #[thread_kind = MainThreadOnly]
    #[ivars = State]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl WKURLSchemeHandler for Delegate {
        #[unsafe(method(webView:startURLSchemeTask:))]
        fn webView_startURLSchemeTask(
            &self,
            view: &WKWebView,
            task: &ProtocolObject<dyn WKURLSchemeTask>,
        ) {
            // This callback is synchronous on the AppKit thread; it never outlives the scheme task.
            unsafe {
                let request = task.request();
                if self.bound_to(view)
                    && request
                        .HTTPMethod()
                        .is_some_and(|method| method.to_string() == "GET")
                    && let Some(url) = request.URL()
                    && let Some(address) = url.absoluteString()
                    && let Some(root) = self.ivars().resources.as_ref()
                    && let Some((bytes, mime)) = read_resource(root, &address.to_string())
                {
                    // WKWebView may give a custom scheme an opaque origin. Only this view
                    // has the scheme handler, and all returned resources are public, local files.
                    let headers = NSDictionary::from_slices(
                        &[
                            &*NSString::from_str("Content-Type"),
                            &*NSString::from_str("Access-Control-Allow-Origin"),
                        ],
                        &[&*NSString::from_str(mime), &*NSString::from_str("*")],
                    );
                    if let Some(response) =
                        NSHTTPURLResponse::initWithURL_statusCode_HTTPVersion_headerFields(
                            NSHTTPURLResponse::alloc(),
                            &url,
                            200,
                            Some(&NSString::from_str("HTTP/1.1")),
                            Some(&headers),
                        )
                    {
                        task.didReceiveResponse(&response);
                        task.didReceiveData(&NSData::with_bytes(&bytes));
                        task.didFinish();
                        return;
                    }
                }
                let error = NSError::errorWithDomain_code_userInfo(
                    &NSString::from_str("SuperPoE2PassiveTree"),
                    404,
                    None,
                );
                task.didFailWithError(&error);
            }
        }

        #[unsafe(method(webView:stopURLSchemeTask:))]
        fn webView_stopURLSchemeTask(
            &self,
            _view: &WKWebView,
            _task: &ProtocolObject<dyn WKURLSchemeTask>,
        ) {
        }
    }

    unsafe impl WKNavigationDelegate for Delegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn webView_decidePolicyForNavigationAction_decisionHandler(
            &self,
            view: &WKWebView,
            action: &WKNavigationAction,
            decision: &DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            // Reject new windows, downloads, subframes, and every other document.
            let allow = unsafe {
                self.bound_to(view)
                    && !action.shouldPerformDownload()
                    && action
                        .targetFrame()
                        .is_some_and(|frame| frame.isMainFrame())
                    && is_tree_page(&action.request())
            };
            if allow {
                self.ivars().ready.set(false);
            }
            decision.call((if allow {
                WKNavigationActionPolicy::Allow
            } else {
                WKNavigationActionPolicy::Cancel
            },));
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn webView_didFailProvisionalNavigation_withError(
            &self,
            _view: &WKWebView,
            _navigation: Option<&WKNavigation>,
            _error: &NSError,
        ) {
            self.ivars()
                .context
                .emit("status", json!("Could not load the bundled passive tree"));
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn webViewWebContentProcessDidTerminate(&self, _view: &WKWebView) {
            self.ivars().ready.set(false);
            self.ivars().context.emit(
                "status",
                json!("Passive tree view stopped. Reopen the tree to retry."),
            );
        }
    }

    unsafe impl WKScriptMessageHandler for Delegate {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn userContentController_didReceiveScriptMessage(
            &self,
            _controller: &WKUserContentController,
            message: &WKScriptMessage,
        ) {
            unsafe {
                let frame = message.frameInfo();
                let Some(view) = message.webView() else {
                    return;
                };
                if !self.bound_to(&view)
                    || !frame.isMainFrame()
                    || !is_tree_page(&frame.request())
                    || message.name().to_string() != MESSAGE_NAME
                {
                    return;
                }
                let Ok(text) = message.body().downcast::<NSString>() else {
                    return;
                };
                if text.length() <= MAX_ACTION_BYTES {
                    self.receive(&view, &text.to_string());
                }
            }
        }
    }
);

fn is_tree_page(request: &NSURLRequest) -> bool {
    request
        .URL()
        .and_then(|url| url.absoluteString())
        .is_some_and(|url| url.to_string() == PAGE)
}

impl Delegate {
    fn bound_to(&self, view: &WKWebView) -> bool {
        ptr::eq(self.ivars().view.get(), view)
    }

    fn receive(&self, view: &WKWebView, text: &str) {
        if text.len() > MAX_ACTION_BYTES {
            return;
        }
        let Ok(action) = serde_json::from_str::<Value>(text) else {
            return;
        };
        if action == json!({"type":"tree.ready"}) {
            self.ivars().ready.set(true);
            self.send_snapshot(view);
            return;
        }
        if !self.ivars().ready.get() {
            return;
        }
        let disposition = self
            .ivars()
            .snapshot
            .borrow()
            .as_ref()
            .map(|snapshot| check_action(snapshot, &action));
        match disposition {
            Some(ActionDisposition::Current) => {
                if action["type"] == "tree.rendered" {
                    self.ivars().context.emit("status", json!(PAGE));
                }
                self.ivars().context.emit("action", action);
            }
            Some(ActionDisposition::Stale) => self.send_snapshot(view),
            _ => {}
        }
    }

    fn send_snapshot(&self, view: &WKWebView) {
        if !self.ivars().ready.get() {
            return;
        }
        if let Some(snapshot) = self.ivars().snapshot.borrow().as_ref() {
            // Quote the JSON as data before embedding it in the fixed dispatch expression.
            let data = Value::String(snapshot.to_string());
            let script = NSString::from_str(&format!(
                "window.dispatchEvent(new CustomEvent('superpoe-tree-snapshot', {{detail: JSON.parse({data})}}))"
            ));
            unsafe {
                view.evaluateJavaScript_completionHandler(&script, None);
            }
        }
    }
}

pub struct Pane {
    view: Retained<WKWebView>,
    delegate: Retained<Delegate>,
    controller: Retained<WKUserContentController>,
}

impl Pane {
    pub fn new(context: ComponentContext, root: &Path) -> Self {
        let mtm = MainThreadMarker::new().expect("NSH component factory runs on the AppKit thread");
        let delegate = Delegate::alloc(mtm).set_ivars(State {
            context,
            resources: root.canonicalize().ok(),
            view: Cell::new(ptr::null()),
            snapshot: RefCell::new(None),
            ready: Cell::new(false),
        });
        unsafe {
            let delegate: Retained<Delegate> = msg_send![super(delegate), init];
            let config = WKWebViewConfiguration::new(mtm);
            config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
            config.setURLSchemeHandler_forURLScheme(
                Some(ProtocolObject::from_ref(&*delegate)),
                &NSString::from_str(SCHEME),
            );
            let controller = config.userContentController();
            controller.addScriptMessageHandler_name(
                ProtocolObject::from_ref(&*delegate),
                &NSString::from_str(MESSAGE_NAME),
            );
            let view = WKWebView::initWithFrame_configuration(
                WKWebView::alloc(mtm),
                NSRect::ZERO,
                &config,
            );
            delegate.ivars().view.set(&*view);
            view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            let url = NSURL::URLWithString(&NSString::from_str(PAGE)).expect("fixed tree URL");
            view.loadRequest(&NSURLRequest::requestWithURL(&url));
            Self {
                view,
                delegate,
                controller,
            }
        }
    }
}

impl NativeComponent for Pane {
    fn view(&self) -> Retained<NSView> {
        Retained::into_super(self.view.clone())
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        if name == "snapshot" {
            self.delegate.ivars().snapshot.replace(value.cloned());
            self.delegate.send_snapshot(&self.view);
        }
    }
}

impl Drop for Pane {
    fn drop(&mut self) {
        self.delegate.ivars().view.set(ptr::null());
        unsafe {
            self.view.stopLoading();
            self.view.setNavigationDelegate(None);
            self.controller
                .removeScriptMessageHandlerForName(&NSString::from_str(MESSAGE_NAME));
        }
    }
}
