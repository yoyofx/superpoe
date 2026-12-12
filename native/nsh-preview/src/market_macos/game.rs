use objc2_app_kit::NSWorkspace;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum CopyModifier {
    Command,
    Control,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct Game {
    pub pid: libc::pid_t,
    pub copy_modifier: CopyModifier,
    launch_time: Option<u64>,
}

pub(super) fn foreground_game() -> Option<Game> {
    let app = NSWorkspace::sharedWorkspace().frontmostApplication()?;
    let pid = app.processIdentifier();
    if app.isTerminated() || pid <= 0 {
        return None;
    }
    let executable = app.executableURL()?.lastPathComponent()?.to_string();
    let bundle = app.bundleURL().and_then(|url| url.lastPathComponent());
    let copy_modifier = copy_modifier(&executable, bundle.map(|name| name.to_string()).as_deref())?;
    let launch_time = app
        .launchDate()
        .map(|date| date.timeIntervalSinceReferenceDate().to_bits());
    Some(Game {
        pid,
        copy_modifier,
        launch_time,
    })
}

pub(super) fn copy_modifier(executable: &str, bundle: Option<&str>) -> Option<CopyModifier> {
    match executable.to_ascii_lowercase().as_str() {
        "path of exile 2" | "pathofexile2" => Some(CopyModifier::Command),
        "pathofexile2.exe"
        | "pathofexile2_x64.exe"
        | "pathofexile2steam.exe"
        | "pathofexile2_x64steam.exe" => Some(CopyModifier::Control),
        // Generic compatibility processes alone could be any game or its launcher.
        "wine" | "wine64" | "wine-preloader" | "wine64-preloader"
            if bundle.is_some_and(|name| {
                name.eq_ignore_ascii_case("Path of Exile 2.app")
                    || name.eq_ignore_ascii_case("PathOfExile2.app")
            }) =>
        {
            Some(CopyModifier::Control)
        }
        _ => None,
    }
}
