use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    time::Duration,
};

use serde::{Deserialize, de::DeserializeOwned};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
    webview::{NewWindowResponse, cookie},
};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, ClearBrowsingDataCompletedHandler,
    Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2_13, ICoreWebView2Profile2},
};
use windows_core::{HSTRING, Interface, w};

type Result<T, E = String> = std::result::Result<T, E>;
static POPUP_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Realm {
    Cn,
    Global,
}

impl Realm {
    fn label(self) -> &'static str {
        match self {
            Self::Cn => "market-cn",
            Self::Global => "market-global",
        }
    }

    fn profile(self) -> [u8; 16] {
        match self {
            Self::Cn => *b"superpoe-poc-cn!",
            Self::Global => *b"superpoe-poc-int",
        }
    }

    fn host(self) -> &'static str {
        match self {
            Self::Cn => "poe.game.qq.com",
            Self::Global => "www.pathofexile.com",
        }
    }

    fn login_url(self) -> Url {
        match self {
            Self::Cn => parse("https://poe.game.qq.com/login?redir=%2Ftrade2"),
            Self::Global => parse("https://www.pathofexile.com/login?redirect=%2Ftrade2"),
        }
    }

    fn allows(self, url: &Url) -> bool {
        if url.as_str() == "about:blank" {
            return true;
        }
        let Some(host) = url.host_str() else {
            return false;
        };
        let allowed = match self {
            Self::Cn => &["qq.com", "wegame.com.cn"],
            Self::Global => &["pathofexile.com", "steamcommunity.com"],
        };
        url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && allowed.iter().any(|&domain| {
                host == domain
                    || host
                        .strip_suffix(domain)
                        .is_some_and(|prefix| prefix.ends_with('.'))
            })
    }
}

fn parse(url: &str) -> Url {
    Url::parse(url).expect("built-in PoC URL must be valid")
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn profile_view<'a>(
    app: &'a AppHandle,
    data: &Path,
    realm: Realm,
    label: &str,
    url: Url,
) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .data_directory(data.to_owned())
        .profile_identifier(realm.profile())
        .devtools(false)
        .on_navigation(move |url| realm.allows(url))
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny)
        .title(format!("SuperPoE2 PoC · {}", realm.host()))
        .inner_size(1050., 760.)
}

fn trade_view<'a>(
    app: &'a AppHandle,
    data: &Path,
    realm: Realm,
    label: &str,
    url: Url,
) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let handle = app.clone();
    let data_dir = data.to_owned();
    profile_view(app, data, realm, label, url).on_new_window(move |url, features| {
        if !realm.allows(&url) {
            return NewWindowResponse::Deny;
        }
        let label = format!(
            "{}-popup-{}",
            realm.label(),
            POPUP_ID.fetch_add(1, Ordering::Relaxed)
        );
        match trade_view(&handle, &data_dir, realm, &label, parse("about:blank"))
            .window_features(features)
            .build()
        {
            Ok(window) => NewWindowResponse::Create { window },
            Err(error) => {
                eprintln!("Could not create login popup: {error}");
                NewWindowResponse::Deny
            }
        }
    })
}

// Run COM on the UI thread but wait on a worker, never in a WebView2 callback.
fn native<T: Send + 'static>(
    view: &WebviewWindow,
    start: impl FnOnce(ICoreWebView2, mpsc::Sender<Result<T>>) -> windows_core::Result<()>
    + Send
    + 'static,
) -> Result<T> {
    let (send, receive) = mpsc::channel();
    view.with_webview(move |platform| {
        let result = unsafe { platform.controller().CoreWebView2() }
            .and_then(|core| start(core, send.clone()));
        if let Err(error) = result {
            let _ = send.send(Err(message(error)));
        }
    })
    .map_err(message)?;
    receive
        .recv_timeout(Duration::from_secs(12))
        .map_err(|_| "WebView2 未返回探针结果。".to_owned())?
}

fn clear_profile(view: &WebviewWindow) -> Result<()> {
    native(view, |core, send| unsafe {
        core.cast::<ICoreWebView2_13>()?
            .Profile()?
            .cast::<ICoreWebView2Profile2>()?
            .ClearBrowsingDataAll(&ClearBrowsingDataCompletedHandler::create(Box::new(
                move |status| {
                    let _ = send.send(status.map_err(message));
                    Ok(())
                },
            )))
    })
}

fn evaluate_probe<T: DeserializeOwned + Send + 'static>(
    view: &WebviewWindow,
    realm: Realm,
    script: &str,
) -> Result<T> {
    let origin = format!("https://{}", realm.host());
    if view.url().map_err(message)?.origin().ascii_serialization() != origin {
        return Err("请先打开本区官方集市，等页面加载后重试".into());
    }
    let expression = format!(
        "(async () => {{ const origin = {origin:?}; if (location.origin !== origin) return null; {script} }})()"
    );
    let params = serde_json::json!({ "expression": expression, "awaitPromise": true, "returnByValue": true }).to_string();
    native(view, move |core, send| unsafe {
        core.CallDevToolsProtocolMethod(
            w!("Runtime.evaluate"),
            &HSTRING::from(params),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, reply| {
                let result = status.map_err(message).and_then(|()| {
                    let value: serde_json::Value = serde_json::from_str(&reply).map_err(message)?;
                    T::deserialize(&value["result"]["value"])
                        .map_err(|_| "请求失败、超时或页面已切换".into())
                });
                let _ = send.send(result);
                Ok(())
            })),
        )
    })
}

fn inspect_http(view: &WebviewWindow, realm: Realm) -> Result<String> {
    let result: (u16, bool) = evaluate_probe(view, realm, r#"
        const response = await fetch(new URL('/api/profile', origin), {
          credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
          signal: AbortSignal.timeout(8000)
        });
        return [response.status, (response.headers.get('content-type') || '').includes('application/json')];
    "#)?;
    Ok(match result {
        (0, _) => "GET /api/profile：重定向（未跟随）".into(),
        (status, true) => format!("GET /api/profile：HTTP {status} · JSON"),
        (status, false) => format!("GET /api/profile：HTTP {status} · 非 JSON"),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Open,
    Login,
    Check,
    Trade,
    Clear,
}

#[tauri::command]
async fn market(
    caller: WebviewWindow,
    app: AppHandle,
    realm: Realm,
    action: Action,
    league: Option<String>,
) -> Result<String> {
    if caller.label() != "main" {
        return Err("仅本地控制台可执行此操作。".into());
    }
    tauri::async_runtime::spawn_blocking(move || manage_market(&app, realm, action, league.as_deref()))
        .await
        .map_err(message)?
}

fn manage_market(app: &AppHandle, realm: Realm, action: Action, league: Option<&str>) -> Result<String> {
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(message)?
        .join("trade-webview2");
    let view = app.get_webview_window(realm.label());
    if matches!(action, Action::Open | Action::Login) {
        let url = if matches!(action, Action::Login) {
            realm.login_url()
        } else {
            parse(&format!("https://{}/trade2", realm.host()))
        };
        if let Some(view) = view {
            view.navigate(url).map_err(message)?;
            view.show().map_err(message)?;
            view.set_focus().map_err(message)?;
        } else {
            trade_view(app, &root, realm, realm.label(), url)
                .build()
                .map_err(message)?;
        }
        return Ok("已打开官方窗口。".into());
    }

    if matches!(action, Action::Trade) {
        let view = view.ok_or("请先打开本区官方集市并登录。")?;
        let league = league.unwrap_or_default().trim();
        if league.len() > 512 {
            return Err("赛季 ID 过长。".into());
        }
        let league = serde_json::to_string(league).map_err(message)?;
        let script = format!("const requestedLeague = {league};\n{}", include_str!("trade_probe.js"));
        return evaluate_probe(&view, realm, &script);
    }

    let tool = || {
        let label = format!("{}-check", realm.label());
        if let Some(view) = app.get_webview_window(&label) {
            return Ok(view);
        }
        profile_view(app, &root, realm, &label, parse("about:blank"))
            .visible(false)
            .build()
            .map_err(message)
    };
    let cookie_present = |view: &WebviewWindow| -> Result<bool> {
        Ok(view
            .cookies_for_url(parse(&format!("https://{}/api/profile", realm.host())))
            .map_err(message)?
            .iter()
            .any(|cookie| cookie.name() == "POESESSID"))
    };

    if matches!(action, Action::Clear) {
        let tool = tool()?;
        let popup_prefix = format!("{}-popup-", realm.label());
        for (label, window) in app.webview_windows() {
            if label == realm.label() || label.starts_with(&popup_prefix) {
                window.destroy().map_err(message)?;
            }
        }
        clear_profile(&tool)?;
        return if cookie_present(&tool)? {
            Err("清理完成后仍检测到 POESESSID。".into())
        } else {
            Ok("已清除本区 WebView2 数据；未检测到 POESESSID。".into())
        };
    }

    let has_cookie = match &view {
        Some(view) => cookie_present(view)?,
        None => cookie_present(&tool()?)?,
    };
    let cookie = if has_cookie {
        "检测到 POESESSID"
    } else {
        "未检测到 POESESSID"
    };
    let http = match view {
        Some(view) => {
            inspect_http(&view, realm).unwrap_or_else(|error| format!("HTTP 探针未完成：{error}"))
        }
        None => "集市未打开；只检查了 Cookie".into(),
    };
    Ok(format!("{cookie}；{http}。"))
}

fn smoke(app: &AppHandle, seed: bool, data: &Path) -> Result<()> {
    if seed {
        fs::create_dir(data).map_err(message)?;
    } else if !data.is_dir() {
        return Err("必须先运行 --smoke-seed。".into());
    }
    let hidden = |realm, label| {
        profile_view(app, data, realm, label, parse("about:blank"))
            .visible(false)
            .build()
            .map_err(message)
    };
    let cn = hidden(Realm::Cn, "smoke-cn")?;
    let global = hidden(Realm::Global, "smoke-global")?;
    let domain = "session-check.invalid";
    let url = parse("https://session-check.invalid/");
    let name = "superpoe_poc_marker";
    let marker_is = |view: &WebviewWindow, want: Option<&str>| -> Result<bool> {
        let cookies = view.cookies_for_url(url.clone()).map_err(message)?;
        let marker = cookies.iter().find(|cookie| cookie.name() == name);
        Ok(marker.map(|cookie| cookie.value()) == want
            && marker.is_none_or(|cookie| cookie.http_only() == Some(true)))
    };
    if seed {
        for (view, marker) in [(&cn, "cn"), (&global, "global")] {
            let cookie = cookie::Cookie::build((name, marker))
                .domain(domain)
                .path("/")
                .secure(true)
                .http_only(true)
                .expires(cookie::time::OffsetDateTime::now_utc() + cookie::time::Duration::days(1))
                .build();
            view.set_cookie(cookie).map_err(message)?;
        }
    }
    let cn_peer = hidden(Realm::Cn, "smoke-cn-peer")?;
    if !marker_is(&cn, Some("cn"))?
        || !marker_is(&cn_peer, Some("cn"))?
        || !marker_is(&global, Some("global"))?
    {
        return Err("同源 HttpOnly Cookie 未按 profile 分流。".into());
    }
    if seed {
        println!("PASS seed: same-origin HttpOnly markers isolated; same-profile views share data");
    } else {
        println!("PASS verify: both isolated HttpOnly markers survived app restart");
        clear_profile(&cn)?;
        if !marker_is(&cn, None)?
            || !marker_is(&cn_peer, None)?
            || !marker_is(&global, Some("global"))?
        {
            return Err("清理国服 profile 的作用域不正确。".into());
        }
        println!("PASS clear: CN cleared in both views; global marker unchanged");
    }
    Ok(())
}

fn smoke_args() -> Result<Option<(bool, PathBuf)>> {
    let mut args = env::args().skip(1);
    let Some(mode) = args.next() else {
        return Ok(None);
    };
    let id = args.next().unwrap_or_default();
    if !matches!(mode.as_str(), "--smoke-seed" | "--smoke-verify")
        || id.is_empty()
        || id.len() > 64
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        || args.next().is_some()
    {
        return Err(
            "Usage: superpoe-tauri-trade-poc [--smoke-seed RUN-ID | --smoke-verify RUN-ID]".into(),
        );
    }
    Ok(Some((
        mode == "--smoke-seed",
        env::temp_dir().join(format!("superpoe-tauri-trade-smoke-{id}")),
    )))
}

fn main() {
    let mode = smoke_args().unwrap_or_else(|error| {
        eprintln!("{error}");
        std::process::exit(2);
    });
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![market])
        .setup(move |app| {
            if let Some((seed, data)) = mode {
                let handle = app.handle().clone();
                std::thread::spawn(move || match smoke(&handle, seed, &data) {
                    Ok(()) => handle.exit(0),
                    Err(error) => {
                        eprintln!("FAIL: {error}");
                        handle.exit(1);
                    }
                });
            } else {
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("SuperPoE2 · 交易会话 PoC")
                    .inner_size(850., 585.)
                    .build()?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("cannot launch SuperPoE2 trade PoC");
}
