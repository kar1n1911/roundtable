//! Reset times from structured fields, durations and wall-clock texts.
use super::clock::{self, Zone};
use regex::Regex;
use rt_protocol::{QuotaSource, QuotaWindow};
use std::sync::LazyLock;

/// A longer relative wait is a unit mistake, not a quota window.
const LONGEST_MS: f64 = 366. * 86_400_000.;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Reset {
    pub at: i64,
    pub source: QuotaSource,
}

fn after(now: i64, seconds: f64, source: QuotaSource) -> Option<Reset> {
    let ms = seconds * 1000.;
    (ms > 0. && ms <= LONGEST_MS).then(|| Reset {
        at: now + ms.round() as i64,
        source,
    })
}

pub(crate) fn window(text: &str) -> QuotaWindow {
    static FIVE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:5|five)-hours?\b|\b(?:5|five)\s+hours?\s+(?:limit|quota|window|usage)\b").unwrap()
    });
    static WEEK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\bweekly\b|\b7-days?\b|\b7\s+days?\s+(?:limit|quota|window|usage)\b").unwrap()
    });
    if FIVE.is_match(text) {
        QuotaWindow::FiveHour
    } else if WEEK.is_match(text) {
        QuotaWindow::Weekly
    } else {
        QuotaWindow::Unknown
    }
}

/// The value of `Retry-After`: seconds or an HTTP date.
pub(crate) fn header(value: &str, now: i64) -> Option<Reset> {
    let value = value.trim();
    if let Ok(seconds) = value.parse::<f64>() {
        return after(now, seconds, QuotaSource::Header);
    }
    let at = chrono::DateTime::parse_from_rfc2822(value).ok()?.timestamp_millis();
    (at > now).then_some(Reset {
        at,
        source: QuotaSource::Header,
    })
}

fn seconds(text: &str) -> f64 {
    static UNIT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(\d+(?:\.\d+)?)\s*([dhms])").unwrap());
    UNIT.captures_iter(text)
        .map(|part| {
            let scale = match part[2].to_ascii_lowercase().as_str() {
                "d" => 86_400.,
                "h" => 3600.,
                "m" => 60.,
                _ => 1.,
            };
            part[1].parse::<f64>().unwrap_or_default() * scale
        })
        .sum()
}

/// Fields of an error body. They can be nested in JSON that is quoted inside a log line.
fn structured(text: &str, now: i64) -> Option<Reset> {
    static RELATIVE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"\\?"resets_in_seconds\\?"\s*:\s*(?:\\?"(\d+(?:\.\d+)?)\\?"|(\d+(?:\.\d+)?))\s*(?:[,}\]\r\n]|$)"#)
            .unwrap()
    });
    static ABSOLUTE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"\\?"resets_at\\?"\s*:\s*\\?"?(\d{10})(?:\.\d+)?\b"#).unwrap());
    static DELAY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"\\?"retryDelay\\?"\s*:\s*\\?"(\d+(?:\.\d+)?)s\\?""#).unwrap());
    static LINE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?im)\bretry-after[ \t]*:[ \t]*([^\r\n]+)").unwrap());
    let source = QuotaSource::Structured;
    let relative = RELATIVE.captures_iter(text).chain(DELAY.captures_iter(text)).filter_map(|parts| {
        let value = parts.iter().skip(1).flatten().next()?;
        after(now, value.as_str().parse().ok()?, source)
    });
    let absolute = ABSOLUTE.captures_iter(text).filter_map(|parts| {
        let at = parts[1].parse::<i64>().ok()? * 1000;
        (at > now).then_some(Reset { at, source })
    });
    let lines = LINE.captures_iter(text).filter_map(|parts| header(&parts[1], now));
    relative.chain(absolute).chain(lines).max_by_key(|reset| reset.at)
}

pub(crate) fn parse(text: &str, now: i64, local: Zone) -> Option<Reset> {
    static EPOCH: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(?:limit|额度)[^\r\n|]*\|\s*(\d{9,11})(?:\D|$)").unwrap());
    static DURATION: LazyLock<Regex> = LazyLock::new(|| {
        let unit = r"\d+(?:\.\d+)?\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])";
        let verb = r"(?:try\s+again|resets?|retry|quota[ \t]+(?:exhausted|exceeded),?[ \t]+available)";
        Regex::new(&format!(
            r"(?i)\b{verb}\s+(?:in|after)\s+(?:about\s+|~\s*)?({unit}(?:(?:\s*(?:,|and)\s*|\s*){unit})*)\b"
        ))
        .unwrap()
    });
    if let Some(reset) = structured(text, now) {
        return Some(reset);
    }
    let source = QuotaSource::Message;
    if let Some(parts) = EPOCH.captures(text) {
        let at = parts[1].parse::<i64>().ok()? * 1000;
        if at > now {
            return Some(Reset { at, source });
        }
    }
    let duration = DURATION.captures(text).and_then(|parts| after(now, seconds(&parts[1]), source));
    duration.or_else(|| clock::find(text, now, local).map(|at| Reset { at, source }))
}
