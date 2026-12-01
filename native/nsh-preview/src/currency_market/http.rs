use serde_json::Value;
use std::time::Duration;

pub(super) fn get(
    host: &str,
    path: &str,
    fixture_port: Option<u16>,
) -> Result<Value, &'static str> {
    let mut body = Vec::new();
    crate::http::get(
        host,
        path,
        fixture_port,
        "application/json",
        8_000_000,
        Duration::from_secs(25),
        |chunk| {
            body.extend_from_slice(chunk);
            Ok(())
        },
    )?;
    serde_json::from_slice(&body).map_err(|_| "Currency provider returned invalid JSON")
}
