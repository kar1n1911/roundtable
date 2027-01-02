use crate::{
    adapters::{agy_cli, limits},
    quota::{
        QuotaExhausted, account_key,
        clock::Zone,
        detect::{self, Limit},
        quota_error,
    },
};
use rt_protocol::{QuotaSource, QuotaWindow};
use std::process::Output;

const NOW: i64 = 1_797_750_000_000;
const ZONE: Zone = Zone::Named(chrono_tz::UTC);

/// `short`, `billing`, `exhausted` or an empty string.
fn class(limit: Option<Limit>) -> &'static str {
    match limit {
        None => "",
        Some(Limit::Throttled(_)) => "short",
        Some(Limit::Exhausted(QuotaExhausted { billing: true, .. })) => "billing",
        Some(Limit::Exhausted(_)) => "exhausted",
    }
}
fn failure(text: &str) -> &'static str {
    class(detect::failure(text, NOW, ZONE))
}
#[cfg(unix)]
fn output(code: i32, stderr: &str, stdout: &str) -> Output {
    Output {
        status: std::os::unix::process::ExitStatusExt::from_raw(code << 8),
        stdout: stdout.into(),
        stderr: stderr.into(),
    }
}
#[cfg(windows)]
fn output(code: i32, stderr: &str, stdout: &str) -> Output {
    Output {
        status: <std::process::ExitStatus as std::os::windows::process::ExitStatusExt>::from_raw(code as u32),
        stdout: stdout.into(),
        stderr: stderr.into(),
    }
}
fn cli(id: &str, stderr: &str, stdout: &str) -> &'static str {
    class(limits::cli(id, &output(1, stderr, stdout), ""))
}

#[test]
fn short_limits_exhaustion_and_bills_differ() {
    for text in [
        "HTTP 429",
        "status 429",
        "429 Too Many Requests",
        "RESOURCE_EXHAUSTED",
        "rate limit",
        "Rate limit reached for gpt-5 on tokens per min. Please try again in 1.2s",
        "Quota exceeded for quota metric, please retry in 20s",
        r#"{"code":429,"status":"RESOURCE_EXHAUSTED","retryDelay":"120s"}"#,
    ] {
        assert_eq!(failure(text), "short", "{text}");
    }
    for text in [
        "Usage limit reached",
        "quota exceeded",
        "quota exhausted",
        "exceeded your current quota",
        "You hit your limit · resets tomorrow",
        "You've hit your weekly limit",
        "Request throttled, please try again at 17:30",
        "You hit your rate limit, try again in 45 minutes",
        "Too Many Requests\nretry-after: 121",
        r#"{"code":"usage_limit_reached","resets_in_seconds":90}"#,
    ] {
        assert_eq!(failure(text), "exhausted", "{text}");
    }
    for text in [
        "insufficient_quota",
        "Your credit balance is too low to access the API",
        "402 Payment Required",
    ] {
        assert_eq!(failure(text), "billing", "{text}");
    }
    for text in ["额度不足", "resets at 12", "Resets in 1h", "HTTP 429", "usage limit"] {
        assert!(quota_error(text), "{text}");
    }
    for text in [
        "network error, please try again",
        "TCP connection resets during handshake",
        "const n=429",
        "task 1429",
        "context limit reached",
        "Invalid authentication credentials",
    ] {
        assert_eq!(failure(text), "", "{text}");
        assert!(!quota_error(text));
    }
    let Some(Limit::Exhausted(found)) = detect::failure("insufficient_quota, resets in 5h", NOW, ZONE) else {
        panic!()
    };
    assert_eq!((found.window, found.reset_at_ms), (QuotaWindow::Billing, None));
    assert_eq!(found.to_string(), "额度不足");
}

#[test]
fn http_uses_status_header_and_body() {
    let http = |status, retry, body| detect::http(status, retry, body, NOW, ZONE);
    assert_eq!(class(http(429, None, "")), "short");
    assert_eq!(class(http(429, Some("120"), "")), "short");
    assert_eq!(class(http(402, None, "")), "billing");
    assert_eq!(class(http(400, None, "credit balance is too low")), "billing");
    assert_eq!(class(http(403, None, "rate limit")), "");
    assert_eq!(class(http(401, None, "usage limit")), "");
    assert_eq!(class(http(503, Some("600"), "usage limit")), "");
    let body = r#"{"error":{"type":"usage_limit_reached","resets_in_seconds":1800}}"#;
    for (retry, body, after, source) in [
        ("600", "", 600_000, QuotaSource::Header),
        ("5", body, 1_800_000, QuotaSource::Structured),
    ] {
        let Some(Limit::Exhausted(found)) = http(429, Some(retry), body) else { panic!() };
        assert_eq!((found.reset_at_ms, found.source), (Some(NOW + after), source));
    }
}

#[test]
fn echoed_prompts_and_answers_do_not_count() {
    let echo = format!("src/quota.mjs 429 Too Many Requests rate limit\n{}", "output\n".repeat(40));
    for stderr in [
        format!("{echo}login failed"),
        "src/quota.mjs\nconst n=429\ninvalid model".into(),
        "quota\nsandbox denied".into(),
    ] {
        assert_eq!(cli("codex", &stderr, ""), "", "{stderr}");
    }
    assert_eq!(cli("codex", &format!("{echo}usage limit"), &"文".repeat(2000)), "exhausted");
    assert_eq!(cli("codex", "error", &format!("{echo}usage limit")), "exhausted");
    assert_eq!(cli("codex", "HTTP 429", "You hit your rate limit, try again in 45 minutes"), "exhausted");

    let prompt = "解释这一行\n  HTTP 429 usage limit reached\n";
    let failed = output(1, "user\nHTTP 429 usage limit reached\nlogin failed", "");
    assert_eq!(class(limits::cli("claude", &failed, prompt)), "");
    assert_eq!(class(limits::cli("claude", &failed, "")), "exhausted");

    let partial = "partial output mentioning RESOURCE_EXHAUSTED, quota exceeded, and too many requests";
    assert_eq!(cli("agy", "agy exited unexpectedly", partial), "");
    assert_eq!(cli("agy", "", "text\nError: RESOURCE_EXHAUSTED: quota exceeded"), "exhausted");
    assert_eq!(cli("agy", "Quota exceeded for quota metric", ""), "exhausted");

    let events = |kind: &str| {
        format!(
            "{{\"type\":\"item.completed\",\"item\":{{\"text\":\"usage limit reached\"}}}}\n{{\"type\":\"turn.failed\",\"error\":{{\"message\":\"{kind}\"}}}}"
        )
    };
    assert_eq!(cli("codex", "", &events("stream closed")), "");
    assert_eq!(cli("codex", "", &events("You've hit your usage limit. Try again in 3 hours")), "exhausted");

    let tail = detect::tail(format!("HEAD{}尾", "文".repeat(3000)).as_bytes(), "");
    assert!(tail.len() <= 4000 && tail.ends_with('尾') && !tail.contains('\u{fffd}'));
}

#[test]
fn successful_exit_counts_only_for_a_bare_notice() {
    let read = |stdout: &str| class(limits::cli("claude", &output(0, "HTTP 429", stdout), ""));
    for text in [
        "Claude AI usage limit reached|4102444800",
        "You've hit your limit · resets 3pm (Asia/Shanghai)\n",
        "5-hour limit reached ∙ resets 3pm\n/upgrade to increase your usage limit.",
        "You’ve hit your weekly limit",
    ] {
        assert_eq!(read(text), "exhausted", "{text}");
    }
    for text in [
        r#"{"op":"say","body":"handle 429 quota exceeded and RESOURCE_EXHAUSTED"}"#,
        "HTTP 429 means the usage limit was reached.",
        "Usage limit reached is the message that Claude prints.",
        "Usage limit reached. This error has two causes.",
        "完成，已处理 usage limit reached",
    ] {
        assert_eq!(read(text), "", "{text}");
    }
}

#[test]
fn keys_follow_accounts_and_pools() {
    for (provider, model, port, key) in [
        ("claude", "opus", None, "claude/*"),
        ("agy", "gemini-3-pro", None, "agy/gemini"),
        ("gemini", "models/gemini-3-pro", None, "agy/gemini"),
        ("agy", "claude-opus-4", None, "agy/other"),
        ("oauth", "gpt-5", None, "chatgpt/*"),
        ("local", "x", Some(1234), "local/1234"),
        ("my-http", "x", None, "my-http/*"),
    ] {
        assert_eq!(account_key(provider, model, port), key);
    }
}

/// A seat without a model runs the default of agy, which is a Gemini model.
#[test]
fn agy_pools_follow_the_company_of_the_model() {
    let report = "Gemini Models\tWeekly Limit Remaining\t0%\t2100-01-01T00:00:00Z\n\
        Claude and GPT models\tWeekly Limit Remaining\t0%\t2100-01-02T00:00:00Z\n";
    let gemini = 4_102_444_800_000;
    let other = gemini + 24 * 60 * 60 * 1000;
    for (model, key, reset) in [
        ("", "agy/gemini", gemini),
        ("gemini-3-pro", "agy/gemini", gemini),
        ("unknown", "agy/gemini", gemini),
        ("claude-opus-4", "agy/other", other),
        ("GPT-5", "agy/other", other),
    ] {
        assert_eq!(account_key("agy", model, None), key, "{model}");
        let found = agy_cli::exhausted_window(report, model, NOW).unwrap();
        assert_eq!(found.reset_at_ms, Some(reset), "{model}");
        let google = agy_cli::company(model) == crate::CompanyId::Google;
        assert_eq!(google, key == "agy/gemini", "{model}");
    }
}
