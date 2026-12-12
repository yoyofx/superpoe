mod browser;

use std::{env, path::PathBuf, rc::Rc};

use browser::{Environment, Pane};
use nsh_base::{button, input};
use nsh_core::{element::desktop::window, prelude::*};
use nsh_platform_windows::{AppOptions, AppSource, Root, run_app};
use serde_json::json;
use url::Url;

const ID: &str = "com.yoyofx.superpoe.nshtradepoc";
const TITLE: &str = "SuperPoE2 · NSH 交易会话 PoC";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Realm {
    Cn,
    Global,
}

impl Realm {
    fn profile(self) -> &'static str {
        match self {
            Self::Cn => "cn",
            Self::Global => "global",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Cn => "国服",
            Self::Global => "国际服",
        }
    }

    fn host(self) -> &'static str {
        match self {
            Self::Cn => "poe.game.qq.com",
            Self::Global => "www.pathofexile.com",
        }
    }

    fn login(self) -> &'static str {
        match self {
            Self::Cn => "https://poe.game.qq.com/login?redir=%2Ftrade2",
            Self::Global => "https://www.pathofexile.com/login?redirect=%2Ftrade2",
        }
    }

    fn allows(self, url: &str, smoke_port: Option<u16>) -> bool {
        if url == "about:blank" {
            return true;
        }
        let Ok(url) = Url::parse(url) else {
            return false;
        };
        let Some(host) = url.host_str() else {
            return false;
        };
        if !url.username().is_empty() || url.password().is_some() {
            return false;
        }
        if let Some(port) = smoke_port {
            return url.scheme() == "http" && host == "localhost" && url.port() == Some(port);
        }
        let allowed = match self {
            Self::Cn => ["qq.com", "wegame.com.cn"],
            Self::Global => ["pathofexile.com", "steamcommunity.com"],
        };
        url.scheme() == "https"
            && url.port().is_none()
            && allowed.iter().any(|domain| {
                host == *domain || host.strip_suffix(domain).is_some_and(|p| p.ends_with('.'))
            })
    }
}

fn action(label: &'static str, invoke: impl Fn() + 'static) -> impl IntoElement {
    button()
        .on_press(invoke)
        .bg(rgb(0x2c4260))
        .rounded(px(4.0))
        .p(px(6.0))
        .child(text(label).text_color(rgb(0xffffff)))
}

fn realm_pane(realm: Realm) -> impl IntoElement {
    let web = element_ref();
    let status = signal("正在初始化 WebView2…".to_owned());
    let league = signal(
        if realm == Realm::Global {
            "Standard"
        } else {
            ""
        }
        .to_owned(),
    );
    let confirm = signal(false);
    let home = web.clone();
    let login = web.clone();
    let inspect = web.clone();
    let trade = web.clone();
    let clear = web.clone();
    view()
        .flex_1()
        .gap(px(8.0))
        .child(text(format!("{} · {}", realm.label(), realm.host())).text_size(px(17.0)))
        .child(
            view()
                .flex_row()
                .gap(px(6.0))
                .child(action("集市", move || home.command("home", json!(null))))
                .child(action("官网登录", move || {
                    login.command("login", json!(null))
                }))
                .child(action("检查登录", move || {
                    inspect.command("inspect", json!(null))
                }))
                .child(action("Search → Fetch", move || {
                    trade.command("trade", json!(league.get()))
                }))
                .child(action("清理本区…", move || {
                    confirm.set(!confirm.get())
                })),
        )
        .child(
            view()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(text("赛季 ID（留空自动）"))
                .child(
                    input()
                        .flex_1()
                        .value(move || league.get())
                        .on_change(move |s: &str| league.set(s.to_owned())),
                ),
        )
        .child(
            view()
                .h(px(34.0))
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    text(move || {
                        if confirm.get() {
                            "仅退出此 PoC 的本区账号".to_owned()
                        } else {
                            status.get()
                        }
                    })
                    .flex_1(),
                )
                .child(when(
                    move || confirm.get(),
                    move || {
                        let clear = clear.clone();
                        action("确认清理", move || {
                            confirm.set(false);
                            clear.command("clear", json!(null));
                        })
                    },
                )),
        )
        .child(
            native(realm.profile())
                .flex_1()
                .bg(rgb(0xe9edf2))
                .element_ref(&web)
                .on_native_event(move |event: &NativeEvent| {
                    if let Some(result) = event.data.as_str() {
                        status.set(result.to_owned());
                    }
                }),
        )
}

#[component]
fn App() -> impl IntoElement {
    window()
        .id("trade")
        .title(TITLE)
        .default_size(size(px(1280.0), px(810.0)))
        .content(dashboard)
}

fn dashboard() -> impl IntoElement {
    view()
        .flex_1()
        .p(px(12.0))
        .gap(px(10.0))
        .bg(rgb(0xf5f7fa))
        .child(text("NSH 原生双栏 · 独立 WebView2 会话 · 仅在官网手动登录"))
        .child(
            view()
                .flex_1()
                .flex_row()
                .gap(px(16.0))
                .child(realm_pane(Realm::Cn))
                .child(realm_pane(Realm::Global)),
        )
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let (data, smoke_port, clear_cn) = match args.next().as_deref() {
        None => (
            PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA 未设置")?)
                .join(ID)
                .join("trade-webview2"),
            None,
            false,
        ),
        Some("--smoke") => {
            let port: u16 = args.next().ok_or("缺少本地测试端口")?.parse()?;
            let id = args.next().ok_or("缺少测试 ID")?;
            let clear_cn = match args.next().as_deref() {
                None => false,
                Some("--clear-cn") => true,
                _ => return Err("无效测试参数".into()),
            };
            if port < 1024
                || id.len() != 32
                || !id.bytes().all(|c| c.is_ascii_hexdigit())
                || args.next().is_some()
            {
                return Err("无效测试端口或 ID".into());
            }
            (
                env::temp_dir().join(format!("superpoe-nsh-trade-smoke-{id}")),
                Some(port),
                clear_cn,
            )
        }
        _ => return Err("用法：superpoe-nsh-trade-poc [--smoke PORT RUN-ID [--clear-cn]]".into()),
    };
    if env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some() {
        return Err("已设置 WEBVIEW2_USER_DATA_FOLDER；为保护既有数据，PoC 拒绝启动。".into());
    }
    let environment = Rc::new(Environment::new(data));
    let options = AppOptions {
        app_id: ID.into(),
        ..AppOptions::default()
    };
    for realm in [Realm::Cn, Realm::Global] {
        let environment = environment.clone();
        options.components.register(
            realm.profile(),
            Rc::new(move |context| {
                Box::new(Pane::new(
                    context,
                    realm,
                    &environment,
                    smoke_port,
                    clear_cn && realm == Realm::Cn,
                ))
            }),
        );
    }
    nsh_platform_windows::set_ui_sets(vec![nsh_base::registry()]);
    let _ = run_app(AppSource::Rust(Root::of::<App>()), options);
    Ok(())
}
