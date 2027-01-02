//! Tells an exhausted quota from a short rate limit, an unpaid bill and other failures.
use super::{
    QuotaExhausted, Throttled,
    clock::Zone,
    reset::{self, Reset},
};
use regex::Regex;
use rt_infra::Error;
use rt_protocol::{QuotaLimit, QuotaWindow};
use std::{collections::HashSet, sync::LazyLock};

/// Waiting up to this long inside the call is cheaper than interrupting the work.
pub(crate) const SHORT_MS: i64 = 120_000;
const TAIL_BYTES: usize = 4000;
const TAIL_LINES: usize = 40;

#[derive(Clone, Debug)]
pub(crate) enum Limit {
    Throttled(Throttled),
    Exhausted(QuotaExhausted),
}
impl From<Limit> for Error {
    fn from(limit: Limit) -> Self {
        match limit {
            Limit::Throttled(error) => error.into(),
            Limit::Exhausted(error) => error.into(),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Grade {
    Billing,
    /// Names the limit of a plan.
    Usage,
    /// Also used for quotas per minute, so a short delay decides.
    Quota,
    Rate,
}

fn grade(text: &str) -> Option<Grade> {
    static BILLING: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\binsufficient_quota\b|\bcredit balance\b[^\r\n]*\b(?:low|insufficient)\b|\binsufficient[_ ](?:credits?|balance|funds)\b|\bbilling[_ ]hard[_ ]limit|\bpayment[_ ]required\b|余额不足").unwrap()
    });
    // These limits say nothing about the plan, although they use the same words.
    static OTHER: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:rate|context|tokens?|turns?|output|length|size|time|memory|file)[ _-]?(?:window[ _-]?)?limits?\b").unwrap()
    });
    static USAGE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)usage[ _-]?limit|limit\s+reached|\b(?:hit|reached)\s+your\s+(?:[\w-]+\s+){0,3}limit\b").unwrap()
    });
    static LINE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?im)(?:^|[^a-z\r\n])limit(?:[^a-z\r\n][^\r\n]*)?\bresets\b|\bresets\b(?:[^\r\n]*[^a-z\r\n])?limit(?:[^a-z]|$)").unwrap()
    });
    static QUOTA: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\bquota[ _-]+(?:exceeded|exhausted)\b|\bexceeded[ \t]+your(?:[ \t]+[\w-]+){0,6}[ \t]+quota\b|额度(?:不足|耗尽|已尽)",
            r"|\bresets?\s+(?:in|at|after)\s+\d|\bresets(?::|\s+(?:in|at|on))?\s+(?:[~<]?(?:\d{1,2}:\d{2}|\d{1,2}\s*[ap]\.?m\b",
            r"|\d+\s*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)\b)|an?\s+(?:minute|hour|day)\b|\d{4}-\d{2}-\d{2}",
            r"|\d{1,2}/\d{1,2}\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b",
            r"|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b[\s,]+(?:at\s+)?\d|tomorrow\b|today\s+at\b|noon\b|midnight\b)"
        ))
        .unwrap()
    });
    static RATE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)rate[ _-]?limit|\btry\s+again\s+(?:in|at)\b|RESOURCE_EXHAUSTED|\b(?:HTTP(?:/[\d.]+)?|status(?: code)?)[ \t:=]+429\b|\bToo[ \t]+Many[ \t]+Requests\b").unwrap()
    });
    if BILLING.is_match(text) {
        return Some(Grade::Billing);
    }
    let plan = OTHER.replace_all(text, " ");
    if USAGE.is_match(&plan) || LINE.is_match(&plan) {
        Some(Grade::Usage)
    } else if QUOTA.is_match(text) {
        Some(Grade::Quota)
    } else {
        RATE.is_match(text).then_some(Grade::Rate)
    }
}
pub(crate) fn mentions_limit(text: &str) -> bool {
    grade(text).is_some()
}

fn limit(grade: Grade, reset: Option<Reset>, text: &str, now: i64) -> Limit {
    let after_ms = reset.map(|reset| reset.at - now);
    let short = match grade {
        Grade::Billing | Grade::Usage => false,
        Grade::Quota => after_ms.is_some_and(|ms| ms <= SHORT_MS),
        Grade::Rate => after_ms.is_none_or(|ms| ms <= SHORT_MS),
    };
    if short {
        return Limit::Throttled(Throttled {
            after_ms,
            diagnostic: text.into(),
        });
    }
    let billing = grade == Grade::Billing;
    let reset = reset.filter(|_| !billing);
    let details = QuotaLimit {
        window: if billing { QuotaWindow::Billing } else { reset::window(text) },
        reset_at_ms: reset.map(|reset| reset.at),
        source: reset.map(|reset| reset.source).unwrap_or_default(),
        billing,
    };
    Limit::Exhausted(QuotaExhausted::new(details, text))
}

/// For text that is known to describe a failure.
pub(crate) fn failure(text: &str, now: i64, local: Zone) -> Option<Limit> {
    grade(text).map(|grade| limit(grade, reset::parse(text, now, local), text, now))
}

pub(crate) fn http(status: u16, retry_after: Option<&str>, body: &str, now: i64, local: Zone) -> Option<Limit> {
    let found = grade(body);
    let grade = match status {
        402 => Grade::Billing,
        429 => found.unwrap_or(Grade::Rate),
        // Other client errors count only when they name the plan or the bill.
        400 | 403 => found.filter(|grade| matches!(grade, Grade::Billing | Grade::Usage))?,
        _ => return None,
    };
    let header = retry_after.and_then(|value| reset::header(value, now));
    let reset = header.into_iter().chain(reset::parse(body, now, local)).max_by_key(|reset| reset.at);
    Some(limit(grade, reset, body, now))
}

/// The end of one output stream without lines that only repeat the prompt.
pub(crate) fn tail(output: &[u8], prompt: &str) -> String {
    let text = String::from_utf8_lossy(output);
    let echoed: HashSet<&str> = prompt.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    let mut lines: Vec<&str> = text
        .trim_end()
        .lines()
        .rev()
        .take(TAIL_LINES)
        .filter(|line| !echoed.contains(line.trim()))
        .collect();
    lines.reverse();
    let text = lines.join("\n");
    text[text.ceil_char_boundary(text.len().saturating_sub(TAIL_BYTES))..].into()
}

/// An answer that is nothing but a limit notice, which some CLIs print with exit code 0.
pub(crate) fn notice(text: &str, now: i64, local: Zone) -> Option<Limit> {
    static NOTICE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)^(?:error:\s*)?(?:(?:claude(?: ai| code)?|codex|gemini)\s+)?",
            r"(?:you(?:['’]ve| have)?\s+(?:hit|reached)\s+your\s+(?:[\w-]+\s+){0,3}limit|(?:(?:5-hour|weekly|daily|session|opus|sonnet)\s+)?(?:usage\s+)?limit\s+reached)",
            r"(?:\s*\|\s*\d{9,11}|[\s.·•∙,|—-]*(?:resets?|(?:please\s+)?try\s+again|upgrade|/upgrade)\b[^{}]*|[.!]?)$"
        ))
        .unwrap()
    });
    let text = text.trim();
    (text.len() <= 400 && text.lines().count() <= 3 && NOTICE.is_match(text))
        .then(|| failure(text, now, local))?
}
