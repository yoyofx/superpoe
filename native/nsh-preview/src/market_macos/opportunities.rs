use dispatch2::DispatchQueue;
use nsh_engine::HostChannel;
use nsh_platform_macos::objc2_app_kit::NSWorkspace;
use serde_json::Value;

pub fn bind_opportunities(host: &HostChannel) {
    host.handle("market.opportunitiesAllowed", |call| {
        DispatchQueue::main().exec_async(move || {
            call.resolve(Value::Bool(game_is_foreground()));
        });
    });
}

fn game_is_foreground() -> bool {
    let Some(app) = NSWorkspace::sharedWorkspace().frontmostApplication() else {
        return false;
    };
    if app.isTerminated() {
        return false;
    }
    let executable = app
        .executableURL()
        .and_then(|url| url.lastPathComponent())
        .map(|name| name.to_string());
    let bundle = app
        .bundleURL()
        .and_then(|url| url.lastPathComponent())
        .map(|name| name.to_string());
    executable.is_some_and(|name| is_poe2_client(&name, bundle.as_deref()))
}

fn is_poe2_client(executable: &str, bundle: Option<&str>) -> bool {
    match executable.to_ascii_lowercase().as_str() {
        "path of exile 2"
        | "pathofexile2"
        | "pathofexile2.exe"
        | "pathofexile2_x64.exe"
        | "pathofexile2steam.exe"
        | "pathofexile2_x64steam.exe" => true,
        // A generic compatibility process alone could be any game or its launcher.
        "wine" | "wine64" | "wine-preloader" | "wine64-preloader" => bundle.is_some_and(|name| {
            name.eq_ignore_ascii_case("Path of Exile 2.app")
                || name.eq_ignore_ascii_case("PathOfExile2.app")
        }),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::is_poe2_client;

    #[test]
    fn only_explicit_poe2_clients_and_game_specific_wrappers_are_allowed() {
        assert!(is_poe2_client(
            "Path of Exile 2",
            Some("Path of Exile 2.app")
        ));
        assert!(is_poe2_client("PathOfExile2Steam.exe", None));
        assert!(is_poe2_client(
            "wine64-preloader",
            Some("Path of Exile 2.app")
        ));
        assert!(!is_poe2_client("wine64-preloader", Some("CrossOver.app")));
        assert!(!is_poe2_client("wine64", None));
        assert!(!is_poe2_client("PathOfExile", Some("Path of Exile.app")));
        assert!(!is_poe2_client("steam_osx", Some("Steam.app")));
        assert!(!is_poe2_client("launcher", Some("Path of Exile 2.app")));
    }
}
