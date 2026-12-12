use super::*;
use webview2_com::HistoryChangedEventHandler;
use windows::Win32::UI::Shell::ShellExecuteW;

impl Market {
    pub(super) fn observe_navigation(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        let starting = Rc::downgrade(self);
        let completed = starting.clone();
        let history = starting.clone();
        unsafe {
            core.add_NavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(move |sender, args| {
                    if let (Some(market), Some(core), Some(args)) =
                        (starting.upgrade(), sender, args)
                    {
                        let mut id = 0;
                        args.NavigationId(&mut id)?;
                        market.navigation_id.set(Some(id));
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
                        let mut id = 0;
                        args.NavigationId(&mut id)?;
                        // An interrupted navigation can finish after its successor has started.
                        if market.navigation_id.get() == Some(id) {
                            market.navigation_id.set(None);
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
                        market.publish_navigation(&core);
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
        let loading = self.navigation_id.get().is_some();
        self.context.emit("navigation", json!({
            "realm": self.realm.profile(), "loading": loading,
            "back": back.as_bool(), "forward": forward.as_bool(),
            "external": !loading && source_url(core).is_ok_and(|url| self.routes.in_market(&url)),
        }));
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
                "stop" if self.navigation_id.get().is_some() => core.Stop()?,
                "open-external" if self.navigation_id.get().is_none() => {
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
