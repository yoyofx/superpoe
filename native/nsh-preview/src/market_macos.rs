//! AppKit marketplace views. WebKit owns each realm's persistent website data.
#![allow(non_snake_case)] // Objective-C delegate method names.

mod favorites;
mod game;
mod game_clipboard;
mod live;
mod opportunities;
mod price;
mod price_hotkey;
mod search;

pub use game_clipboard::bind_read_clipboard;
pub use opportunities::bind_opportunities;
pub use price_hotkey::PriceHotkey;

use crate::{
    live_targets::LiveTargetStore,
    market_favorites::EquipmentRepository,
    market_realm::Realm,
    market_search::{Routes, SearchStore},
    price_check::{AffixDraft, PriceCheck},
};
use block2::{DynBlock, RcBlock};
use nsh_platform_macos::{
    ComponentContext, NativeComponent,
    objc2::{
        AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send,
        rc::{Retained, Weak},
        runtime::ProtocolObject,
    },
    objc2_app_kit::{NSBackingStoreType, NSView, NSWindow, NSWindowDelegate, NSWindowStyleMask},
    objc2_foundation::{
        NSDate, NSError, NSNotification, NSObject, NSObjectProtocol, NSRect, NSSize, NSString,
        NSURL, NSURLRequest, NSUUID,
    },
};
use objc2_web_kit::*;
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    ptr,
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

// Stable per-realm identifiers. Never fall back to WebKit's shared default store.
fn profile_id(realm: Realm) -> &'static str {
    match realm {
        Realm::Cn => "DC7844CD-91DF-419A-A80B-CC2FC30AEEDB",
        Realm::Global => "49985B1A-A3D6-419C-83E5-17CAED7099C2",
    }
}

fn profile_config(realm: Realm, mtm: MainThreadMarker) -> Retained<WKWebViewConfiguration> {
    unsafe {
        let uuid =
            NSUUID::initWithUUIDString(NSUUID::alloc(), &NSString::from_str(profile_id(realm)))
                .expect("fixed marketplace profile UUID");
        let config = WKWebViewConfiguration::new(mtm);
        config.setWebsiteDataStore(&WKWebsiteDataStore::dataStoreForIdentifier(&uuid, mtm));
        config
    }
}

fn uses_profile(config: &WKWebViewConfiguration, realm: Realm) -> bool {
    unsafe { config.websiteDataStore().identifier() }
        .is_some_and(|id| id.UUIDString().to_string() == profile_id(realm))
}

// Run from the packaged executable in CI, before AppKit opens any windows.
pub fn verify_profiles() -> bool {
    let mtm = MainThreadMarker::new().expect("marketplace verification runs on the main thread");
    nsh_platform_macos::objc2::rc::autoreleasepool(|_| unsafe {
        let cn = profile_config(Realm::Cn, mtm);
        let global = profile_config(Realm::Global, mtm);
        let default = WKWebViewConfiguration::new(mtm);
        uses_profile(&cn, Realm::Cn)
            && uses_profile(&global, Realm::Global)
            && !uses_profile(&cn, Realm::Global)
            && !uses_profile(&global, Realm::Cn)
            && !uses_profile(&default, Realm::Cn)
            && !uses_profile(&default, Realm::Global)
            && cn.websiteDataStore().isPersistent()
            && global.websiteDataStore().isPersistent()
    })
}

fn address(request: &NSURLRequest) -> Option<String> {
    request
        .URL()?
        .absoluteString()
        .map(|value| value.to_string())
}

fn load(view: &WKWebView, target: &str) -> Option<Retained<WKNavigation>> {
    let url = NSURL::URLWithString(&NSString::from_str(target)).expect("fixed marketplace URL");
    unsafe { view.loadRequest(&NSURLRequest::requestWithURL(&url)) }
}

struct Popup {
    view: Retained<WKWebView>,
    window: Retained<NSWindow>,
}

struct State {
    context: ComponentContext,
    realm: Realm,
    searches: Arc<SearchStore>,
    routes: Routes,
    equipment: Arc<EquipmentRepository>,
    price_check: Arc<PriceCheck>,
    affix_draft: RefCell<Option<AffixDraft>>,
    price_listings: RefCell<Option<crate::price_check::PriceListingBatch>>,
    price_epoch: Cell<u64>,
    find_better: RefCell<crate::find_better::Paging>,
    live_targets: Arc<LiveTargetStore>,
    live: RefCell<crate::market_live::Sessions>,
    selection: RefCell<Option<favorites::Selection>>,
    operating: Arc<AtomicBool>,
    document: Cell<u64>,
    main: Cell<*const WKWebView>,
    shown: Cell<bool>,
    popup: RefCell<Option<Popup>>,
    clearing: Cell<bool>,
    blank_navigation: RefCell<Option<Retained<WKNavigation>>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "SuperPoE2MarketDelegate"]
    #[thread_kind = MainThreadOnly]
    #[ivars = State]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl WKNavigationDelegate for Delegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn webView_decidePolicyForNavigationAction_decisionHandler(
            &self,
            view: &WKWebView,
            action: &WKNavigationAction,
            decision: &DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let allow = unsafe {
                !action.shouldPerformDownload()
                    && address(&action.request()).is_some_and(|url| {
                        let frame = action.targetFrame();
                        self.allows_navigation(view, &url)
                            && (frame.is_some() || self.is_main(view))
                    })
            };
            decision.call((if allow {
                WKNavigationActionPolicy::Allow
            } else {
                WKNavigationActionPolicy::Cancel
            },));
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn webView_decidePolicyForNavigationResponse_decisionHandler(
            &self,
            view: &WKWebView,
            response: &WKNavigationResponse,
            decision: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let allow = unsafe {
                response.canShowMIMEType()
                    && response
                        .response()
                        .URL()
                        .and_then(|url| url.absoluteString())
                        .is_some_and(|url| self.allows_navigation(view, &url.to_string()))
            };
            decision.call((if allow {
                WKNavigationResponsePolicy::Allow
            } else {
                WKNavigationResponsePolicy::Cancel
            },));
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn webView_didStartProvisionalNavigation(
            &self,
            view: &WKWebView,
            _navigation: Option<&WKNavigation>,
        ) {
            if self.is_main(view) {
                self.clear_price_listings();
                self.ivars().find_better.borrow_mut().clear();
                self.stop_live(view, "paused");
            }
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn webView_didCommitNavigation(
            &self,
            view: &WKWebView,
            _navigation: Option<&WKNavigation>,
        ) {
            if self.is_main(view) {
                let document = &self.ivars().document;
                document.set(document.get().wrapping_add(1));
                self.reset_listing_selection();
                self.ivars().affix_draft.take();
                self.clear_price_listings();
                self.ivars().find_better.borrow_mut().clear();
                self.stop_live(view, "paused");
            }
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn webView_didFinishNavigation(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            if self.is_main(view) && self.is_blank_navigation(navigation) {
                self.ivars().blank_navigation.take();
                self.clear_store(view);
            }
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn webView_didFailProvisionalNavigation_withError(
            &self,
            view: &WKWebView,
            navigation: Option<&WKNavigation>,
            error: &NSError,
        ) {
            self.navigation_failed(view, navigation, error);
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn webView_didFailNavigation_withError(
            &self,
            view: &WKWebView,
            navigation: Option<&WKNavigation>,
            error: &NSError,
        ) {
            self.navigation_failed(view, navigation, error);
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn webViewWebContentProcessDidTerminate(&self, view: &WKWebView) {
            if self.is_main(view) {
                self.stop_live(view, "connection-failed");
            }
            if self.is_main(view) && self.ivars().blank_navigation.take().is_some() {
                self.finish_clear("clear-failed");
            } else if self.owns(view) && !self.ivars().clearing.get() {
                self.say("navigation-failed");
            }
        }
    }

    unsafe impl WKUIDelegate for Delegate {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn webView_createWebViewWithConfiguration_forNavigationAction_windowFeatures(
            &self,
            view: &WKWebView,
            config: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _features: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            let state = self.ivars();
            let allowed = unsafe {
                self.is_main(view)
                    && state.shown.get()
                    && !state.clearing.get()
                    && !action.shouldPerformDownload()
                    && action.targetFrame().is_none()
                    && action
                        .sourceFrame()
                        .and_then(|source| address(&source.request()))
                        .is_some_and(|url| url != "about:blank" && state.realm.allows(&url, None))
                    && address(&action.request()).is_some_and(|url| state.realm.allows(&url, None))
            };
            if allowed {
                self.open_popup(config)
            } else {
                None
            }
        }

        #[unsafe(method(webViewDidClose:))]
        fn webViewDidClose(&self, view: &WKWebView) {
            if !self.is_main(view) && self.owns(view) {
                self.close_popup();
            }
        }
    }

    unsafe impl NSWindowDelegate for Delegate {
        #[unsafe(method(windowWillClose:))]
        fn windowWillClose(&self, _notification: &NSNotification) {
            if let Some(popup) = self.detach_popup() {
                popup.window.setContentView(None);
            }
        }
    }
);

impl Delegate {
    fn is_main(&self, view: &WKWebView) -> bool {
        ptr::eq(self.ivars().main.get(), view)
    }

    fn owns(&self, view: &WKWebView) -> bool {
        self.is_main(view)
            || self
                .ivars()
                .popup
                .borrow()
                .as_ref()
                .is_some_and(|popup| ptr::eq(&*popup.view, view))
    }

    fn allows_navigation(&self, view: &WKWebView, url: &str) -> bool {
        let state = self.ivars();
        if state.clearing.get() {
            return self.is_main(view) && url == "about:blank";
        }
        self.owns(view) && state.realm.allows(url, None)
    }

    fn is_blank_navigation(&self, navigation: Option<&WKNavigation>) -> bool {
        navigation.is_some_and(|navigation| {
            self.ivars()
                .blank_navigation
                .borrow()
                .as_ref()
                .is_some_and(|blank| ptr::eq(&**blank, navigation))
        })
    }

    fn navigation_failed(
        &self,
        view: &WKWebView,
        navigation: Option<&WKNavigation>,
        error: &NSError,
    ) {
        if !self.owns(view) {
            return;
        }
        if self.is_main(view) && self.is_blank_navigation(navigation) {
            self.ivars().blank_navigation.take();
            self.finish_clear("clear-failed");
        } else if !self.ivars().clearing.get() && error.code() != -999 {
            // Do not expose NSError descriptions or URLs: they can contain login parameters.
            self.say("navigation-failed");
        }
    }

    fn say(&self, status: &str) {
        let state = self.ivars();
        say_status(
            &state.context,
            state.realm,
            status,
            state.clearing.get() || state.operating.load(Ordering::Acquire),
        );
    }
}

fn say_status(context: &ComponentContext, realm: Realm, status: &str, busy: bool) {
    context.emit(
        "status",
        json!({"realm": realm.profile(), "state": status, "ready": true, "busy": busy}),
    );
}

impl Delegate {
    fn open_popup(&self, config: &WKWebViewConfiguration) -> Option<Retained<WKWebView>> {
        let state = self.ivars();
        if state.popup.borrow().is_some() {
            self.say("popup-active");
            return None;
        }
        if !uses_profile(config, state.realm) {
            self.say("popup-failed");
            return None;
        }
        let mtm = self.mtm();
        unsafe {
            // Returning a view built with the supplied configuration preserves window.opener.
            let view =
                WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), NSRect::ZERO, config);
            view.setNavigationDelegate(Some(ProtocolObject::from_ref(self)));
            view.setUIDelegate(Some(ProtocolObject::from_ref(self)));
            let window = NSWindow::initWithContentRect_styleMask_backing_defer(
                NSWindow::alloc(mtm),
                NSRect::new(Default::default(), NSSize::new(860.0, 680.0)),
                NSWindowStyleMask::Titled
                    | NSWindowStyleMask::Closable
                    | NSWindowStyleMask::Resizable,
                NSBackingStoreType::Buffered,
                false,
            );
            window.setReleasedWhenClosed(false);
            window.setTitle(&NSString::from_str(match state.realm {
                Realm::Cn => "Official marketplace — poe.game.qq.com",
                Realm::Global => "Official marketplace — www.pathofexile.com",
            }));
            window.setContentView(Some(&view));
            window.setDelegate(Some(ProtocolObject::from_ref(self)));
            state.popup.replace(Some(Popup {
                view: view.clone(),
                window: window.clone(),
            }));
            window.center();
            window.makeKeyAndOrderFront(None);
            Some(view)
        }
    }

    fn detach_popup(&self) -> Option<Popup> {
        let popup = self.ivars().popup.take()?;
        popup.window.setDelegate(None);
        unsafe {
            popup.view.setUIDelegate(None);
            popup.view.setNavigationDelegate(None);
            popup.view.stopLoading();
        }
        Some(popup)
    }

    fn close_popup(&self) {
        if let Some(popup) = self.detach_popup() {
            popup.window.setContentView(None);
            popup.window.close();
        }
    }

    fn clear_store(&self, view: &WKWebView) {
        let config = unsafe { view.configuration() };
        if !uses_profile(&config, self.ivars().realm) {
            self.finish_clear("clear-failed");
            return;
        }
        let delegate = Weak::from(self);
        let view = view.retain();
        let complete = RcBlock::new(move || {
            if let Some(delegate) = delegate.load() {
                delegate.finish_clear("cleared");
                delegate.home(&view);
            }
        });
        unsafe {
            config
                .websiteDataStore()
                .removeDataOfTypes_modifiedSince_completionHandler(
                    &WKWebsiteDataStore::allWebsiteDataTypes(self.mtm()),
                    &NSDate::distantPast(),
                    &complete,
                );
        }
    }

    fn finish_clear(&self, status: &str) {
        self.ivars().clearing.set(false);
        self.say(status);
    }

    fn home(&self, view: &WKWebView) {
        load(
            view,
            &format!("https://{}/trade2", self.ivars().realm.host()),
        );
    }
}

pub struct Pane {
    view: Retained<WKWebView>,
    delegate: Retained<Delegate>,
}

impl Pane {
    pub fn new(
        context: ComponentContext,
        realm: Realm,
        searches: Arc<SearchStore>,
        equipment: Arc<EquipmentRepository>,
        price_check: Arc<PriceCheck>,
        live_targets: Arc<LiveTargetStore>,
    ) -> Self {
        let mtm = MainThreadMarker::new().expect("NSH component factory runs on the AppKit thread");
        let delegate = Delegate::alloc(mtm).set_ivars(State {
            context,
            realm,
            searches,
            routes: Routes::new(realm, None),
            equipment,
            price_check,
            affix_draft: RefCell::new(None),
            price_listings: RefCell::new(None),
            price_epoch: Cell::new(0),
            find_better: RefCell::default(),
            live_targets,
            live: RefCell::default(),
            selection: RefCell::new(None),
            operating: Arc::new(AtomicBool::new(false)),
            document: Cell::new(0),
            main: Cell::new(ptr::null()),
            shown: Cell::new(false),
            popup: RefCell::new(None),
            clearing: Cell::new(false),
            blank_navigation: RefCell::new(None),
        });
        unsafe {
            let delegate: Retained<Delegate> = msg_send![super(delegate), init];
            let config = profile_config(realm, mtm);
            search::install_capture(&config, &delegate.ivars().routes);
            let view = WKWebView::initWithFrame_configuration(
                WKWebView::alloc(mtm),
                NSRect::ZERO,
                &config,
            );
            delegate.ivars().main.set(&*view);
            view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            view.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            delegate.home(&view);
            Self { view, delegate }
        }
    }
}

impl NativeComponent for Pane {
    fn view(&self) -> Retained<NSView> {
        Retained::into_super(self.view.clone())
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        if name != "shown" {
            return;
        }
        let shown = value.and_then(Value::as_bool) == Some(true);
        self.delegate.ivars().shown.set(shown);
        if shown {
            self.delegate.say("ready");
        } else {
            self.delegate.ivars().affix_draft.take();
            self.delegate.clear_price_listings();
            self.delegate.ivars().find_better.borrow_mut().clear();
            self.delegate.close_popup();
        }
    }

    fn command(&mut self, name: &str, args: &Value) {
        // A running realm polls while hidden, independently of browsing commands.
        if name == "live-poll" {
            return self.delegate.poll_live(&self.view);
        }
        if name == "live-stop" {
            return self.delegate.pause_live(&self.view, args);
        }
        let state = self.delegate.ivars();
        if name == "clear-price-listings" {
            self.delegate.clear_price_listings();
            return;
        }
        if name == "clear-find-better" {
            state.find_better.borrow_mut().clear();
            return;
        }
        if !state.shown.get() || state.clearing.get() || state.operating.load(Ordering::Acquire) {
            return;
        }
        match name {
            "live-read" => self.delegate.read_live(),
            "live-create" => self.delegate.create_live_target(args),
            "live-set-priority" => self.delegate.set_live_priority(args),
            "live-complete" => self.delegate.complete_live(&self.view, args),
            "live-delete" => self.delegate.delete_live(&self.view, args),
            "live-sync" => self.delegate.sync_live(&self.view, args),
            "visit-live-opportunity" => self.delegate.visit_live_opportunity(&self.view, args),
            "live-start" => self.delegate.start_live(&self.view, args),
            "price-page" => self.delegate.price_page(&self.view, args),
            "price-check" => self.delegate.start_price_check(&self.view, args, false),
            "find-better-search" => self.delegate.find_better_search(&self.view, args),
            "find-better-next" => self.delegate.find_better_next(&self.view, args),
            "find-better-visit" => self.delegate.visit_find_better_listing(&self.view, args),
            "find-better-favorite" => self.delegate.favorite_find_better_listing(&self.view, args),
            "find-better-open" => self.delegate.open_find_better_listing(&self.view, args),
            "prepare-price-affixes" => self.delegate.start_price_check(&self.view, args, true),
            "submit-price-affixes" => self.delegate.submit_price_affixes(&self.view, args),
            "price-draft-from-favorite" => self.delegate.price_draft_from_favorite(args),
            "read-listings" => self.delegate.read_listings(&self.view),
            "focus-listing" => self.delegate.focus_listing(&self.view, args),
            "favorite-listing" => self.delegate.favorite_listing(&self.view, args),
            "favorite-price-listing" => self.delegate.favorite_price_listing(&self.view, args),
            "open-price-listing" => self.delegate.open_price_listing(&self.view, args),
            "visit-price-listing" => self.delegate.visit_price_listing(&self.view, args),
            "open-favorite-source" => self.delegate.open_favorite_source(&self.view, args),
            "list-favorites" => self.delegate.list_favorites(),
            "save-search" => self.delegate.save_search(&self.view, None),
            "replace-search" if !args.is_null() => {
                self.delegate.save_search(&self.view, Some(args))
            }
            "save-search-code" if args.is_null() => self.delegate.save_search_code(&self.view),
            "official-filter" => self.delegate.official_filter(&self.view, args),
            "restore-search" => self.delegate.restore_search(&self.view, args, false),
            "refresh-search-code" if !args.is_null() => {
                self.delegate.restore_search(&self.view, args, true)
            }
            "list-searches" => self.delegate.list_searches(),
            "home" => {
                self.delegate.stop_live(&self.view, "paused");
                self.delegate.home(&self.view);
            }
            "login" => {
                self.delegate.stop_live(&self.view, "paused");
                self.delegate.close_popup();
                load(&self.view, state.realm.login());
            }
            "reload" => {
                self.delegate.stop_live(&self.view, "paused");
                unsafe {
                    self.view.reload();
                }
            }
            "clear" => {
                self.delegate.stop_live(&self.view, "paused");
                state.clearing.set(true);
                self.delegate.say("clearing");
                self.delegate.close_popup();
                unsafe {
                    self.view.stopLoading();
                }
                if let Some(nav) = load(&self.view, "about:blank") {
                    state.blank_navigation.replace(Some(nav));
                } else {
                    self.delegate.finish_clear("clear-failed");
                }
            }
            _ => {}
        }
    }
}

impl Drop for Pane {
    fn drop(&mut self) {
        self.delegate.stop_live(&self.view, "paused");
        self.delegate.ivars().main.set(ptr::null());
        self.delegate.close_popup();
        unsafe {
            self.view.setUIDelegate(None);
            self.view.setNavigationDelegate(None);
            self.view.stopLoading();
        }
    }
}
