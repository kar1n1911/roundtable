use rt_providers::config::Configs;
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Temporary,
    Format,
    Implementation,
    Check,
    Test,
    Review,
    Defect,
    Environment,
    Quota,
    Login,
    Safety,
}
#[derive(Debug, thiserror::Error)]
#[error("{1}")]
pub struct Failure(pub Kind, pub String);
impl Kind {
    pub fn of(error: &rt_infra::Error) -> Self {
        if error.is::<rt_providers::quota::QuotaExhausted>() {
            return Self::Quota;
        }
        error.downcast_ref::<Failure>().map_or(Self::Safety, |failure| failure.0)
    }
    pub fn repairable(self) -> bool {
        matches!(
            self,
            Self::Implementation | Self::Check | Self::Test | Self::Review
        )
    }
    pub fn provider(message: &str) -> Self {
        let s = message.to_lowercase();
        if rt_providers::quota::quota_error(message) || s.contains("额度") {
            Self::Quota
        } else if [
            "401",
            "403",
            "not signed",
            "unauthorized",
            "login",
            "登录",
            "api key",
            "认证",
        ]
        .iter()
        .any(|k| s.contains(k))
        {
            Self::Login
        } else if [
            "timeout",
            "timed out",
            "超时",
            "temporar",
            "connection reset",
            "502",
            "503",
            "504",
            "网络",
        ]
        .iter()
        .any(|k| s.contains(k))
        {
            Self::Temporary
        } else {
            Self::Environment
        }
    }
}
pub fn clean(configs: &Configs, mut text: String) -> String {
    for cfg in configs.values() {
        text = cfg.redact(text);
    }
    let start = text.ceil_char_boundary(text.len().saturating_sub(8192));
    text[start..].replace('\0', "")
}
pub fn verdict(text: &str) -> Option<(&'static str, &str)> {
    ["[OK]", "[OK_WITH_NOTES]", "[DISPUTE]"]
        .into_iter()
        .find_map(|tag| text.trim().strip_prefix(tag).map(|note| (tag, note.trim())))
}
