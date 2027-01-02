//! Ported from `tests/verify-quota.mjs` of 1.x.
use crate::{
    adapters::agy_cli::exhausted_window,
    quota::{clock::Zone, reset},
};
use rt_protocol::{QuotaSource, QuotaWindow};

const STOCKHOLM: Zone = Zone::Named(chrono_tz::Europe::Stockholm);

/// `2026-06-15T14:10` is local, with `Z` it is UTC.
fn at(text: &str) -> i64 {
    let (text, zone) = match text.strip_suffix('Z') {
        Some(text) => (text, Zone::Named(chrono_tz::UTC)),
        None => (text, STOCKHOLM),
    };
    let text = if text.len() == 16 { format!("{text}:00") } else { text.into() };
    let wall = chrono::NaiveDateTime::parse_from_str(&text, "%Y-%m-%dT%H:%M:%S").unwrap();
    zone.instants(wall)[0]
}
fn parse(text: &str, now: i64) -> Option<i64> {
    reset::parse(text, now, STOCKHOLM).map(|reset| reset.at)
}
#[track_caller]
fn check(cases: &[(&str, &str, &str)]) {
    for (now, text, expected) in cases {
        let expected = (!expected.is_empty()).then(|| at(expected));
        assert_eq!(parse(text, at(now)), expected, "{text:?} at {now}");
    }
}

#[test]
fn clock_times_and_days() {
    let afternoon = "2026-06-15T14:10";
    let evening = "2026-06-15T16:20";
    check(&[
        (afternoon, "You've hit your limit · resets 3pm", "2026-06-15T15:00"),
        (afternoon, "5-hour limit reached · resets at 3:30pm", "2026-06-15T15:30"),
        (afternoon, "Weekly limit reached · resets 15:00", "2026-06-15T15:00"),
        (afternoon, "resets 3 p.m.", "2026-06-15T15:00"),
        (evening, "Limit reached, resets 3pm", "2026-06-16T15:00"),
        (evening, "Please try again at 3:05 PM", "2026-06-16T15:05"),
        ("2026-06-15T15:00", "Limit reached, resets 15:00", "2026-06-15T15:01"),
        ("2026-06-15T23:40", "resets at 12:30am", "2026-06-16T00:30"),
        ("2026-06-15T23:20", "try again at 1:05 AM", "2026-06-16T01:05"),
        ("2026-12-31T23:50", "resets 00:15", "2027-01-01T00:15"),
        ("2026-06-15T11:00", "resets 12pm", "2026-06-15T12:00"),
        (afternoon, "resets at 2026-06-15T20:00:00Z", "2026-06-15T20:00Z"),
        (afternoon, "resets at 2026-06-15 20:00 (UTC)", "2026-06-15T20:00Z"),
        (afternoon, "resets at 2026-06-15T20:00:00.5+02:00", "2026-06-15T18:00Z"),
    ]);
    for bad in [
        "Quota exceeded without timestamp",
        "resets 25:00",
        "resets 13pm",
        "resets 3:75pm",
        "resets 3 times",
        "resets 3pmx",
        "resets at 2026-13-40T20:00:00Z",
        "resets at 2020-01-01T20:00:00Z",
        "resets Feb 30, 2027 at 3pm",
        "resets Jan 1, 2020 at 3pm",
    ] {
        assert_eq!(parse(bad, at(afternoon)), None, "{bad}");
    }
}

#[test]
fn undated_times_have_ten_minutes_of_grace() {
    check(&[
        ("2026-12-21T00:03Z", "resets 23:59 UTC", "2026-12-21T00:04Z"),
        ("2026-12-21T00:03Z", "resets 23:53 UTC", "2026-12-21T00:04Z"),
        ("2026-12-21T00:03Z", "resets 23:52:59 UTC", "2026-12-21T23:52:59Z"),
        ("2026-12-31T16:03Z", "resets 23:59 (Asia/Shanghai)", "2026-12-31T16:04Z"),
    ]);
}

#[test]
fn dates_and_zones() {
    let morning = "2026-12-20T05:30Z";
    let now = "2026-12-20T14:30Z";
    check(&[
        (morning, "resets 3pm (Japan)", "2026-12-20T06:00Z"),
        (morning, "resets 3pm Japan", "2026-12-20T06:00Z"),
        (morning, "resets 3pm (Singapore)", "2026-12-20T07:00Z"),
        (morning, "resets 3pm Singapore", "2026-12-20T07:00Z"),
        (morning, "resets 3pm (Pro)", "2026-12-20T14:00Z"),
        (morning, "resets 3pm usage", "2026-12-20T14:00Z"),
        (morning, "resets 3pm\n(Japan)", "2026-12-20T14:00Z"),
        (morning, "resets 3pm\r\nSingapore", "2026-12-20T14:00Z"),
        (morning, "resets 3pm on Dec 21 (Japan)", "2026-12-21T06:00Z"),
        (now, "resets 3pm (UTC)", "2026-12-20T15:00Z"),
        (now, "resets 3pm UTC", "2026-12-20T15:00Z"),
        (now, "resets 3pm GMT-5", "2026-12-20T20:00Z"),
        (now, "resets 3pm GMT+2", "2026-12-21T13:00Z"),
        (now, "resets 3pm UTC+05:30", "2026-12-21T09:30Z"),
        (now, "resets 3pm (Asia/Shanghai)", "2026-12-21T07:00Z"),
        (now, "resets 3pm asia/shanghai.", "2026-12-21T07:00Z"),
        (now, "Try again at 3:00 PM on Dec 25.", "2026-12-25T14:00Z"),
        (now, "resets Dec 25, 3pm", "2026-12-25T14:00Z"),
        (now, "resets December 25 at 3pm", "2026-12-25T14:00Z"),
        (now, "resets Jan 1, 3pm UTC", "2027-01-01T15:00Z"),
        (now, "resets Feb 29, 3pm UTC", "2028-02-29T15:00Z"),
        (now, "resets 15:20", "2026-12-20T14:31Z"),
        (now, "resets 15:19", "2026-12-21T14:19Z"),
        (now, "resets at\r\n3pm UTC", "2026-12-20T15:00Z"),
        (now, "resets 3pm (Invalid/Zone)", ""),
        (now, "resets 3pm GMT+99", ""),
    ]);
    let codex = "You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 3:03 PM.";
    for text in [codex.to_owned(), codex.replace("at 3:03", "at\n3:03")] {
        for extra in ["", "src/quota.mjs", "gpt-5", "(UTC)", "Asia/Shanghai"] {
            let text = format!("{text}\n{extra}");
            assert_eq!(parse(&text, at("2026-12-20T13:30Z")), Some(at("2026-12-20T14:03Z")));
        }
    }
}

#[test]
fn daylight_saving_repeats_and_skips_times() {
    check(&[
        ("2026-11-01T05:45Z", "resets Nov 1, 1:30am (America/New_York)", "2026-11-01T06:30Z"),
        ("2026-11-01T05:45Z", "resets 1:30am (America/New_York)", "2026-11-01T06:30Z"),
        ("2026-12-20T14:30Z", "resets Mar 8, 2:30am (America/New_York)", "2027-03-08T07:30Z"),
        ("2026-03-08T16:30Z", "resets 2:30am (America/New_York)", "2026-03-09T06:30Z"),
        ("2026-11-01T05:30Z", "resets 1:30am (America/New_York)", "2026-11-01T05:30Z"),
        ("2026-11-01T06:30Z", "resets 1:30am (America/New_York)", "2026-11-01T06:30Z"),
    ]);
}

#[test]
fn durations_and_structured_fields() {
    let now = 1_797_750_000_000;
    for (text, seconds) in [
        ("Usage limit reached. Please try again in 2 hours 5 minutes.", 7500.),
        ("Quota exhausted, available in 37 minutes", 2220.),
        ("Command finished in 2 seconds\nERROR: try again in 37 minutes", 2220.),
        ("retry in 5 minutes", 300.),
        ("resets in 5m", 300.),
        ("try again in 300 seconds", 300.),
        ("Your quota will reset after 2h5m10s", 7510.),
        ("Please retry in 20.5s.", 20.5),
        ("Claude AI usage limit reached|1797753600", 3600.),
        ("Claude 额度已尽 |1797753600", 3600.),
        ("HTTP 429 Too Many Requests\r\nRetry-After: 120\r\n", 120.),
        ("Retry-After: Sun, 20 Dec 2026 08:00:00 GMT", 3600.),
        (r#"{"error":{"type":"usage_limit_reached","resets_in_seconds":1800}}"#, 1800.),
        (r#"429 response: {"detail":{"resets_in_seconds":90.5}}"#, 90.5),
        (r#"log: "{\"resets_in_seconds\":\"60\"}""#, 60.),
        (r#"{"resets_at":1797753600}"#, 3600.),
        (r#"{"retryDelay": "20s"}"#, 20.),
        ("retry-after: 5\n{\"resets_in_seconds\":1800}", 1800.),
    ] {
        assert_eq!(parse(text, now), Some(now + (seconds * 1000.) as i64), "{text}");
    }
    for bad in [
        "Usage limit exceeded",
        "Error in 3 modules",
        "Failed in 3d pipeline",
        "Build available in 2 hours",
        "Built in 2 hours\nerror: 429 Too Many Requests",
        "retry in 3 months",
        "retry in 500ms",
        "resets in 99999999 days",
        "retry-after: abc",
        "retry-after: -10",
        "retry-after: NaN",
        r#"{"resets_in_seconds":0}"#,
        r#"{"resets_in_seconds":-5}"#,
        r#"{"error":"rate_limit"}"#,
        "usage limit reached|1000000000",
    ] {
        assert_eq!(parse(bad, now), None, "{bad}");
    }
    let source = |text| reset::parse(text, now, STOCKHOLM).unwrap().source;
    assert_eq!(source("retry-after: 9"), QuotaSource::Header);
    assert_eq!(source(r#"{"resets_in_seconds":9}"#), QuotaSource::Structured);
    assert_eq!(source("resets in 9s"), QuotaSource::Message);
    assert_eq!(reset::window("5-hour limit reached"), QuotaWindow::FiveHour);
    assert_eq!(reset::window("7 day limit"), QuotaWindow::Weekly);
}

#[test]
fn agy_report_uses_the_latest_empty_window() {
    use QuotaWindow::*;
    let now = at("2026-12-20T07:00Z");
    let find = |report: &str, model: &str| {
        exhausted_window(report, model, now).map(|found| (found.reset_at_ms.unwrap(), found.window))
    };
    let (soon, late) = ("2026-12-20T08:00:00Z", "2026-12-25T00:00:00Z");
    let report = format!(
        "\x1b[1mGemini Models\x1b[0m\tWeekly Limit Remaining\t0%\t{late}\r\nGemini Models\tFive Hour Limit Remaining\t0%\t{soon}\r\n\
         Claude and GPT models\tWeekly\t100%\t\r\nClaude and GPT models\t5-Hour Quota\t0%\t{soon}"
    );
    let (soon_ms, late_ms) = (at("2026-12-20T08:00Z"), at("2026-12-25T00:00Z"));
    for model in ["gemini-2.5-pro", "Gemini Carbon (High)", "models/gemini-3", ""] {
        assert_eq!(find(&report, model), Some((late_ms, Weekly)));
    }
    for model in ["claude-sonnet-4-5", "gpt-5"] {
        assert_eq!(find(&report, model), Some((soon_ms, FiveHour)));
    }
    let same = format!("Gemini Models\tWeek\t0%\t{late}\nGemini Models\tFive Hour\t0%\t{late}");
    assert_eq!(find(&same, "gemini-3"), Some((late_ms, Weekly)));
    for bad in [
        format!("Gemini Models\tFive Hour\t12%\t{soon}\nClaude and GPT models\tWeekly\t0%\t{late}"),
        "Gemini Models\tFive Hour\t0%\tnot-a-date".into(),
        "Gemini Models\tFive Hour\t0%\t2026-12-20T06:00:00Z".into(),
        String::new(),
    ] {
        assert_eq!(find(&bad, "gemini-3"), None, "{bad}");
    }
}
