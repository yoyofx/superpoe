use super::*;
use std::time::Instant;
use webview2_com::{HistoryChangedEventHandler, ProcessFailedEventHandler};
use windows::Win32::UI::Shell::ShellExecuteW;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NavigationFailure {
    Load,
    Renderer,
    Unresponsive,
    Browser,
}

impl NavigationFailure {
    fn code(self) -> &'static str {
        match self {
            Self::Load => "load",
            Self::Renderer => "renderer",
            Self::Unresponsive => "unresponsive",
            Self::Browser => "browser",
        }
    }
}

#[derive(Clone, Copy, Default)]
pub(super) struct NavigationState {
    active: Option<u64>,
    started: Option<Instant>,
    stalled: bool,
    failure: Option<NavigationFailure>,
}

impl NavigationState {
    fn start(&mut self, id: u64) {
        self.active = Some(id);
        self.started = Some(Instant::now());
        self.stalled = false;
        if matches!(
            self.failure,
            Some(NavigationFailure::Load | NavigationFailure::Renderer)
        ) {
            self.failure = None;
        }
    }

    fn complete(&mut self, id: u64, success: bool, cancelled: bool) -> bool {
        if self.active != Some(id) {
            return false;
        }
        self.active = None;
        self.started = None;
        self.stalled = false;
        if success {
            self.failure = None;
        } else if !cancelled
            && !matches!(
                self.failure,
                Some(NavigationFailure::Browser | NavigationFailure::Unresponsive)
            )
        {
            self.failure = Some(NavigationFailure::Load);
        }
        true
    }

    fn process_failed(&mut self, kind: COREWEBVIEW2_PROCESS_FAILED_KIND) -> bool {
        let failure = match kind {
            COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => NavigationFailure::Browser,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => NavigationFailure::Renderer,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => {
                NavigationFailure::Unresponsive
            }
            _ => return false,
        };
        self.active = None;
        self.started = None;
        self.stalled = false;
        self.failure = Some(failure);
        true
    }

    fn report_stall(&mut self) -> bool {
        if self.active.is_none()
            || self.stalled
            || !self
                .started
                .is_some_and(|start| start.elapsed().as_secs() >= 20)
        {
            return false;
        }
        self.stalled = true;
        true
    }
}

impl Market {
    pub(super) fn observe_navigation(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        let starting = Rc::downgrade(self);
        let completed = starting.clone();
        let history = starting.clone();
        let process = starting.clone();
        let epoch = self.controller_epoch.get();
        unsafe {
            core.add_NavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(move |sender, args| {
                    if let (Some(market), Some(core), Some(args)) =
                        (starting.upgrade(), sender, args)
                    {
                        if market.controller_epoch.get() != epoch {
                            return Ok(());
                        }
                        let mut id = 0;
                        args.NavigationId(&mut id)?;
                        let mut navigation = market.navigation.get();
                        navigation.start(id);
                        market.navigation.set(navigation);
                        log::info!("Market {} navigation started", market.realm.profile());
                        market.clear_price_listings();
                        market.find_better.borrow_mut().clear();
                        market.publish_navigation(&core);
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
            core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                    if let (Some(market), Some(core), Some(args)) =
                        (completed.upgrade(), sender, args)
                    {
                        if market.controller_epoch.get() != epoch {
                            return Ok(());
                        }
                        let mut id = 0;
                        args.NavigationId(&mut id)?;
                        let mut navigation = market.navigation.get();
                        if navigation.active == Some(id) {
                            let mut success = BOOL::default();
                            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                            args.IsSuccess(&mut success)?;
                            if !success.as_bool() {
                                args.WebErrorStatus(&mut status)?;
                            }
                            let elapsed = navigation.started.map(|start| start.elapsed().as_millis());
                            let cancelled = status == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED;
                            navigation.complete(id, success.as_bool(), cancelled);
                            market.navigation.set(navigation);
                            if !success.as_bool() && !cancelled {
                                log::warn!("Market {} navigation failed: {:?}, elapsed_ms={elapsed:?}", market.realm.profile(), status);
                            } else {
                                log::info!("Market {} navigation finished: success={}, cancelled={cancelled}, elapsed_ms={elapsed:?}", market.realm.profile(), success.as_bool());
                            }
                            market.publish_navigation(&core);
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
            core.add_HistoryChanged(
                &HistoryChangedEventHandler::create(Box::new(move |sender, _| {
                    if let (Some(market), Some(core)) = (history.upgrade(), sender) {
                        if market.controller_epoch.get() == epoch {
                            market.publish_navigation(&core);
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
            core.add_ProcessFailed(
                &ProcessFailedEventHandler::create(Box::new(move |sender, args| {
                    if let (Some(market), Some(core), Some(args)) =
                        (process.upgrade(), sender, args)
                    {
                        if market.controller_epoch.get() != epoch {
                            return Ok(());
                        }
                        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                        args.ProcessFailedKind(&mut kind)?;
                        log::warn!(
                            "Market {} WebView process failed: {:?}",
                            market.realm.profile(),
                            kind
                        );
                        let mut navigation = market.navigation.get();
                        if navigation.process_failed(kind) {
                            // Ignore any late events from the failed controller, even if
                            // they arrive after a replacement has been created.
                            market.controller_epoch.set(epoch.wrapping_add(1));
                            market.navigation.set(navigation);
                            market
                                .document_epoch
                                .set(market.document_epoch.get().wrapping_add(1));
                            market.clear_price_listings();
                            market.find_better.borrow_mut().clear();
                            market.stop_live(&core, "paused");
                            market.ready.set(false);
                            market.set_busy(false);
                            market.form_busy.set(false);
                            market.publish_navigation(&core);
                            market.say("browser-failed");
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
        }
        Ok(())
    }

    // Do not send URLs (especially login redirects) to the UI, or overwrite
    // the last search, Live or price-check status with a navigation update.
    pub(super) fn publish_navigation(&self, core: &ICoreWebView2) {
        let mut back = BOOL::default();
        let mut forward = BOOL::default();
        unsafe {
            let _ = core.CanGoBack(&mut back);
            let _ = core.CanGoForward(&mut forward);
        }
        let navigation = self.navigation.get();
        let loading = navigation.active.is_some();
        self.context.emit("navigation", json!({
            "realm": self.realm.profile(), "loading": loading,
            "back": back.as_bool(), "forward": forward.as_bool(),
            "external": !loading && navigation.failure.is_none() && source_url(core).is_ok_and(|url| self.routes.in_market(&url)),
            "failure": navigation.failure.map(NavigationFailure::code),
            "stalled": navigation.stalled,
        }));
    }

    pub(super) fn poll_navigation(&self, core: &ICoreWebView2) {
        let mut navigation = self.navigation.get();
        if navigation.report_stall() {
            log::warn!("Market {} navigation stalled", self.realm.profile());
            self.navigation.set(navigation);
            self.publish_navigation(core);
        }
    }

    pub(super) fn navigate_toolbar(&self, core: &ICoreWebView2, command: &str) -> Result<()> {
        if !self.window.0.shown.get() {
            return Ok(());
        }
        unsafe {
            let mut allowed = BOOL::default();
            match command {
                "back" => {
                    core.CanGoBack(&mut allowed)?;
                    if allowed.as_bool() {
                        core.GoBack()?;
                    }
                }
                "forward" => {
                    core.CanGoForward(&mut allowed)?;
                    if allowed.as_bool() {
                        core.GoForward()?;
                    }
                }
                "stop" if self.navigation.get().active.is_some() => core.Stop()?,
                "open-external"
                    if self.navigation.get().active.is_none()
                        && self.navigation.get().failure.is_none() =>
                {
                    // Resolve again on click; the page may have changed via pushState.
                    let url = source_url(core)?;
                    if !self.routes.in_market(&url) {
                        return Err(missing());
                    }
                    if let Some(path) = &self.external_evidence {
                        return crate::library::write_atomic(path, url.as_bytes())
                            .map_err(|_| missing());
                    }
                    let opened = ShellExecuteW(
                        self.window.0.hwnd.get(),
                        w!("open"),
                        &HSTRING::from(url),
                        PCWSTR::null(),
                        PCWSTR::null(),
                        SW_SHOWNORMAL,
                    );
                    if opened.0 as isize <= 32 {
                        return Err(missing());
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_load_retries_without_accepting_stale_navigation_events() {
        let mut state = NavigationState::default();
        state.start(1);
        state.start(2);
        assert!(!state.complete(1, false, false));
        assert_eq!(state.active, Some(2));
        assert_eq!(state.failure, None);
        assert!(state.complete(2, false, false));
        assert_eq!(state.failure, Some(NavigationFailure::Load));
        state.start(3);
        assert_eq!(state.failure, None);
        assert!(state.complete(3, true, false));
        assert_eq!(state.failure, None);
    }

    #[test]
    fn cancel_is_not_an_error_and_browser_failures_are_not_masked() {
        let mut state = NavigationState::default();
        state.start(1);
        assert!(state.complete(1, false, true));
        assert_eq!(state.failure, None);
        state.start(2);
        assert!(state.process_failed(COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED));
        assert!(!state.complete(2, true, false));
        state.start(3);
        assert_eq!(state.failure, Some(NavigationFailure::Browser));
        assert!(state.complete(3, false, false));
        assert_eq!(state.failure, Some(NavigationFailure::Browser));
        state.start(4);
        assert!(state.complete(4, true, false));
        assert_eq!(state.failure, None);
    }

    #[test]
    fn process_failure_only_blocks_for_the_main_renderer_or_browser() {
        let mut state = NavigationState::default();
        state.start(1);
        assert!(!state.process_failed(COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED));
        assert_eq!(state.active, Some(1));
        assert!(state.process_failed(COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED));
        assert_eq!(state.failure, Some(NavigationFailure::Renderer));
        state.start(2);
        assert_eq!(state.failure, None);
        assert!(state.process_failed(COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE));
        assert_eq!(state.failure, Some(NavigationFailure::Unresponsive));
    }

    #[test]
    fn a_stalled_navigation_is_reported_once_and_reset_on_retry() {
        let mut state = NavigationState::default();
        assert!(!state.report_stall());
        state.start(1);
        assert!(!state.report_stall());
        state.started = Some(Instant::now() - std::time::Duration::from_secs(20));
        assert!(state.report_stall());
        assert!(!state.report_stall());
        state.start(2);
        assert!(!state.stalled);
        assert!(!state.report_stall());
        assert!(state.complete(2, true, false));
        assert!(!state.report_stall());
    }

    #[test]
    fn reset_preserves_cookies_and_does_not_clear_other_profile_kinds() {
        let kinds = ClearMode::cookie_preserving_kinds().0;
        assert_ne!(
            kinds & COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_DOM_STORAGE.0,
            0
        );
        assert_ne!(kinds & COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE.0, 0);
        assert_eq!(kinds & COREWEBVIEW2_BROWSING_DATA_KINDS_COOKIES.0, 0);
        assert_eq!(kinds & COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_SITE.0, 0);
        assert_eq!(kinds & COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_PROFILE.0, 0);
        assert_eq!(
            kinds & COREWEBVIEW2_BROWSING_DATA_KINDS_PASSWORD_AUTOSAVE.0,
            0
        );
        assert_ne!(Realm::Cn.profile(), Realm::Global.profile());
    }

    #[test]
    fn reset_waits_for_its_blank_navigation_not_the_old_page() {
        let mut cn = ResetNavigation::default();
        let global = ResetNavigation::default();
        cn.started(8, "https://example.invalid/");
        assert!(!cn.completed(8));
        cn.started(9, "about:blank");
        cn.started(10, "about:blank");
        assert!(!cn.completed(8));
        assert!(!cn.completed(10));
        assert!(cn.completed(9));
        assert!(!global.completed(9));
    }

    #[test]
    fn recovery_is_single_flight_and_independent_per_realm() {
        let cn = AttemptFlag::default();
        let global = AttemptFlag::default();
        assert!(cn.start());
        assert!(!cn.start());
        assert!(global.start());
        assert!(cn.in_progress());
        cn.finish();
        assert!(!cn.in_progress());
        assert!(global.in_progress());
        // A failed or finished attempt stays idle until the next explicit click.
        assert!(cn.start());
        cn.finish();
        global.finish();
    }
}
