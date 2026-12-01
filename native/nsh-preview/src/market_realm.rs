use url::Url;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Realm {
    Cn,
    Global,
}

impl Realm {
    pub fn profile(self) -> &'static str {
        match self {
            Self::Cn => "cn",
            Self::Global => "global",
        }
    }

    #[cfg(windows)]
    pub fn label(self) -> &'static str {
        match self {
            Self::Cn => "国服",
            Self::Global => "国际服",
        }
    }

    pub(crate) fn host(self) -> &'static str {
        match self {
            Self::Cn => "poe.game.qq.com",
            Self::Global => "www.pathofexile.com",
        }
    }

    pub fn login(self) -> &'static str {
        match self {
            Self::Cn => "https://poe.game.qq.com/login?redir=%2Ftrade2",
            Self::Global => "https://www.pathofexile.com/login?redirect=%2Ftrade2",
        }
    }

    pub fn allows(self, url: &str, smoke_port: Option<u16>) -> bool {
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

#[cfg(test)]
mod tests {
    use super::Realm;

    #[test]
    fn official_navigation_is_scoped_to_realm_hosts() {
        let cn = "https://poe.game.qq.com/trade2";
        let global = "https://www.pathofexile.com/trade2";
        assert!(Realm::Cn.allows(cn, None));
        assert!(Realm::Global.allows(global, None));
        assert!(!Realm::Cn.allows(global, None));
        assert!(!Realm::Global.allows(cn, None));
        assert!(!Realm::Cn.allows("https://qq.com.example/trade2", None));
        assert!(!Realm::Global.allows("https://name@www.pathofexile.com/trade2", None));
        assert!(!Realm::Cn.allows("http://localhost:58123/start/cn", None));
        assert!(Realm::Cn.allows("http://localhost:58123/start/cn", Some(58123)));
        assert!(!Realm::Cn.allows("http://127.0.0.1:58123/start/cn", Some(58123)));
        assert!(!Realm::Cn.allows(cn, Some(58123)));
    }
}
