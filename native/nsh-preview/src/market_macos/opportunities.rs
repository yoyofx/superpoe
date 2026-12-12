use super::game::foreground_game;
use dispatch2::DispatchQueue;
use nsh_engine::HostChannel;
use serde_json::Value;

pub fn bind_opportunities(host: &HostChannel) {
    host.handle("market.opportunitiesAllowed", |call| {
        DispatchQueue::main().exec_async(move || {
            call.resolve(Value::Bool(foreground_game().is_some()));
        });
    });
}

#[cfg(test)]
mod tests {
    use crate::market_macos::game::{CopyModifier, copy_modifier};

    #[test]
    fn only_explicit_poe2_clients_and_game_specific_wrappers_are_allowed() {
        assert_eq!(
            copy_modifier("Path of Exile 2", Some("Path of Exile 2.app")),
            Some(CopyModifier::Command)
        );
        assert_eq!(
            copy_modifier("PathOfExile2Steam.exe", None),
            Some(CopyModifier::Control)
        );
        assert_eq!(
            copy_modifier("wine64-preloader", Some("Path of Exile 2.app")),
            Some(CopyModifier::Control)
        );
        assert_eq!(
            copy_modifier("wine64-preloader", Some("CrossOver.app")),
            None
        );
        assert_eq!(copy_modifier("wine64", None), None);
        assert_eq!(
            copy_modifier("PathOfExile", Some("Path of Exile.app")),
            None
        );
        assert_eq!(copy_modifier("steam_osx", Some("Steam.app")), None);
        assert_eq!(copy_modifier("launcher", Some("Path of Exile 2.app")), None);
    }
}
