//! Recognizes exhausted quotas, reads their reset times and keeps resting accounts idle.
pub(crate) mod clock;
pub(crate) mod detect;
mod guard;
pub(crate) mod reset;
#[cfg(test)]
mod tests;

pub(crate) use guard::guarded;
pub use guard::QuotaLedger;
use rt_protocol::{AccountCooldown, QuotaLimit, QuotaSource, QuotaWindow};

/// A limit that outlasts the call. The text keeps `额度不足`, which older callers match.
#[derive(Clone, Debug)]
pub struct QuotaExhausted {
    /// See [`account_key`]. Adapters leave it empty and the guard fills it in.
    pub key: String,
    pub window: QuotaWindow,
    pub reset_at_ms: Option<i64>,
    pub source: QuotaSource,
    /// Needs a payment, so waiting does not help.
    pub billing: bool,
    /// Redacted end of the provider output, for diagnosis only. Never part of a snapshot.
    pub diagnostic: String,
}

// Written by hand because thiserror would take `source` for an underlying error.
impl std::fmt::Display for QuotaExhausted {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("额度不足")
    }
}
impl std::error::Error for QuotaExhausted {}

impl QuotaExhausted {
    pub fn new(limit: QuotaLimit, diagnostic: &str) -> Self {
        Self {
            key: String::new(),
            window: limit.window,
            reset_at_ms: limit.reset_at_ms,
            source: limit.source,
            billing: limit.billing,
            diagnostic: diagnostic.into(),
        }
    }
    /// One line for the user, such as `额度不足，约 15:00 恢复`.
    pub fn notice(&self) -> String {
        notice(&self.limit(), chrono::Local::now())
    }
    pub fn limit(&self) -> QuotaLimit {
        QuotaLimit {
            window: self.window,
            reset_at_ms: self.reset_at_ms,
            source: self.source,
            billing: self.billing,
        }
    }
}
impl From<AccountCooldown> for QuotaExhausted {
    fn from(cooldown: AccountCooldown) -> Self {
        Self {
            key: cooldown.key,
            ..Self::new(cooldown.limit, "")
        }
    }
}

/// Names the day unless the reset is today.
pub(crate) fn notice<Tz: chrono::TimeZone>(limit: &QuotaLimit, now: chrono::DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    if limit.billing {
        return "额度不足，需要充值或更换付款方式".into();
    }
    let reset = limit.reset_at_ms.and_then(|ms| now.timezone().timestamp_millis_opt(ms).single());
    match reset.filter(|reset| *reset > now) {
        Some(reset) if reset.date_naive() == now.date_naive() => {
            format!("额度不足，约 {} 恢复", reset.format("%H:%M"))
        }
        Some(reset) => format!("额度不足，约 {} 恢复", reset.format("%-m 月 %-d 日 %H:%M")),
        None => "额度不足，没有给出恢复时间，请稍后再试".into(),
    }
}

/// A short rate limit. The guard waits for it inside the call.
#[derive(Clone, Debug, thiserror::Error)]
#[error("服务限流，请稍后重试")]
pub(crate) struct Throttled {
    pub after_ms: Option<i64>,
    pub diagnostic: String,
}

/// The account and quota pool behind a seat. Seats with the same key share their limit.
pub fn account_key(provider: &str, model: &str, port: Option<u16>) -> String {
    match (provider, port) {
        ("agy" | "gemini", _) if is_gemini(model) => "agy/gemini".into(),
        ("agy" | "gemini", _) => "agy/other".into(),
        ("oauth", _) => "chatgpt/*".into(),
        // Different ports are different servers.
        ("local", Some(port)) => format!("local/{port}"),
        _ => format!("{provider}/*"),
    }
}
/// Agy has one pool for Claude and GPT. Everything else uses the other, including an empty model,
/// which stands for the default.
pub(crate) fn is_gemini(model: &str) -> bool {
    crate::adapters::agy_cli::company(model) == crate::CompanyId::Google
}

/// For errors that lost their type on the way, such as plain texts of custom adapters.
pub fn quota_error(message: &str) -> bool {
    message.contains("额度不足") || detect::mentions_limit(message)
}
