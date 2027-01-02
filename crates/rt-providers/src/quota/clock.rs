//! Wall-clock times such as `3pm (Asia/Shanghai)` as instants.
use chrono::{DateTime, Days, FixedOffset, Local, NaiveDate, NaiveDateTime, NaiveTime, Offset, TimeZone};
use chrono_tz::Tz;
use regex::Regex;
use std::sync::LazyLock;

const GRACE_MS: i64 = 600_000;

#[derive(Clone, Copy, Debug)]
pub(crate) enum Zone {
    Local,
    Named(Tz),
    Fixed(FixedOffset),
}

fn instants<Z: TimeZone>(zone: &Z, wall: NaiveDateTime) -> Vec<i64> {
    let found = zone.from_local_datetime(&wall);
    let mut all: Vec<_> = [found.clone().earliest(), found.latest()]
        .into_iter()
        .flatten()
        .map(|time| time.timestamp_millis())
        .collect();
    all.dedup();
    all
}

impl Zone {
    fn wall(self, now: i64) -> Option<NaiveDateTime> {
        let utc = DateTime::from_timestamp_millis(now)?;
        let offset = match self {
            Self::Local => utc.with_timezone(&Local).offset().fix(),
            Self::Named(zone) => utc.with_timezone(&zone).offset().fix(),
            Self::Fixed(offset) => offset,
        };
        Some(utc.with_timezone(&offset).naive_local())
    }
    /// A clock change can skip a wall time or repeat it, so there are zero to two instants.
    pub fn instants(self, wall: NaiveDateTime) -> Vec<i64> {
        match self {
            Self::Local => instants(&Local, wall),
            Self::Named(zone) => instants(&zone, wall),
            Self::Fixed(offset) => instants(&offset, wall),
        }
    }
}

enum Suffix {
    /// Ordinary words, such as the name of a plan.
    None,
    /// Looks like a zone but is not one. Guessing would give a wrong time.
    Unknown,
    Known(Zone, usize),
}

fn fixed(name: &str) -> Option<Option<Zone>> {
    static OFFSET: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^(?:UTC|GMT)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$").unwrap());
    let parts = OFFSET.captures(name)?;
    let number = |index| {
        parts
            .get(index)
            .map_or(Some(0), |text| text.as_str().parse::<i32>().ok())
    };
    let seconds = (|| {
        let (hours, minutes) = (number(2)?, number(3)?);
        let size = (hours <= 23 && minutes <= 59).then_some((hours * 60 + minutes) * 60)?;
        Some(if parts.get(1).is_some_and(|sign| sign.as_str() == "-") { -size } else { size })
    })();
    Some(seconds.and_then(FixedOffset::east_opt).map(Zone::Fixed))
}

/// Reads a zone that directly follows the time on the same line.
fn suffix(rest: &str) -> Suffix {
    let text = rest.trim_start_matches([' ', '\t']);
    let skipped = rest.len() - text.len();
    let (name, length) = if let Some(inner) = text.strip_prefix('(') {
        let Some(end) = inner.find([')', '\r', '\n']) else {
            return Suffix::None;
        };
        (&inner[..end], end + 2)
    } else {
        let end = text
            .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '/' | '+' | '-' | ':')))
            .unwrap_or(text.len());
        let name = text[..end].trim_end_matches(':');
        (name, name.len())
    };
    if let Some(zone) = fixed(name) {
        return zone.map_or(Suffix::Unknown, |zone| Suffix::Known(zone, skipped + length));
    }
    let known = chrono_tz::TZ_VARIANTS.iter().find(|zone| zone.name().eq_ignore_ascii_case(name));
    match known {
        Some(zone) => Suffix::Known(Zone::Named(*zone), skipped + length),
        None if name.contains('/') => Suffix::Unknown,
        None => Suffix::None,
    }
}

struct Day {
    month: u32,
    day: u32,
    year: Option<i32>,
}
const MONTHS: &str = r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}\b(?:,?\s+\d{4}\b)?";

fn day(text: &str) -> Option<Day> {
    let names = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    let prefix = text.get(..3)?.to_ascii_lowercase();
    let month = names.iter().position(|name| *name == prefix)? as u32 + 1;
    let mut numbers = text.split(|c: char| !c.is_ascii_digit()).filter(|part| !part.is_empty());
    Some(Day {
        month,
        day: numbers.next()?.parse().ok()?,
        year: numbers.next().and_then(|year| year.parse().ok()),
    })
}

fn time(parts: &regex::Captures) -> Option<NaiveTime> {
    let number = |index| parts.get(index).map(|text| text.as_str().parse::<u32>());
    let hour = number(1)?.ok()?;
    let half = parts.get(4).map(|text| text.as_str().to_ascii_lowercase());
    // A bare number is not a time.
    if half.is_none() && parts.get(2).is_none() {
        return None;
    }
    let hour = match half {
        Some(half) if (1..=12).contains(&hour) => hour % 12 + if half.starts_with('p') { 12 } else { 0 },
        Some(_) => return None,
        None => hour,
    };
    NaiveTime::from_hms_opt(
        hour,
        number(2).transpose().ok()?.unwrap_or(0),
        number(3).transpose().ok()?.unwrap_or(0),
    )
}

fn next(now: i64, time: NaiveTime, day: Option<Day>, zone: Zone) -> Option<i64> {
    use chrono::Datelike;
    let today = zone.wall(now)?.date();
    if let Some(Day { month, day, year }) = day {
        // Up to eight years cover February 29 across a century without a leap day.
        let years = year.map_or(today.year()..=today.year() + 8, |year| year..=year);
        return years
            .filter_map(|year| NaiveDate::from_ymd_opt(year, month, day))
            .flat_map(|date| zone.instants(date.and_time(time)))
            .find(|at| *at >= now);
    }
    // Yesterday matters for a reset that passed just before midnight.
    let first = today.checked_sub_days(Days::new(1))?;
    for date in first.iter_days().take(4) {
        let all = zone.instants(date.and_time(time));
        if let Some(at) = all.iter().copied().find(|at| *at >= now)
            && (all.len() > 1 || at > now)
        {
            return Some(at);
        }
        if all.last().is_some_and(|at| *at <= now && now - at <= GRACE_MS) {
            return Some(now + 60_000);
        }
    }
    None
}

/// Finds `resets 3pm`, `try again at 3:05 PM on Dec 25` or `resets at 2026-12-20T15:00:00Z`.
pub(crate) fn find(text: &str, now: i64, local: Zone) -> Option<i64> {
    static VERB: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:try\s+again\s+at|resets?(?:\s+at|\s+on|:)?|reset_at:?)\s+").unwrap()
    });
    static ISO: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?").unwrap()
    });
    static BEFORE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&format!(r"(?i)^(?:on\s+)?({MONTHS})(?:,\s*|\s+)(?:at\s+)?")).unwrap()
    });
    static AFTER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(&format!(r"(?i)^\s+on\s+({MONTHS})")).unwrap());
    static TIME: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?(?:\s*([ap](?:m\b|\.m\.?)))?").unwrap()
    });
    for verb in VERB.find_iter(text) {
        let mut rest = &text[verb.end()..];
        if let Some(parts) = ISO.captures(rest) {
            let clock = if parts[2].len() == 5 { format!("{}:00", &parts[2]) } else { parts[2].into() };
            let wall = format!("{}T{clock}", &parts[1]);
            let Ok(wall) = NaiveDateTime::parse_from_str(&wall, "%Y-%m-%dT%H:%M:%S") else {
                continue;
            };
            let zone = match parts.get(3).map(|zone| zone.as_str()) {
                Some("Z") => fixed("UTC").flatten(),
                Some(offset) => fixed(&format!("UTC{offset}")).flatten(),
                None => match suffix(&rest[parts[0].len()..]) {
                    Suffix::Known(zone, _) => Some(zone),
                    Suffix::Unknown => None,
                    Suffix::None => Some(local),
                },
            };
            if let Some(at) = zone.and_then(|zone| zone.instants(wall).into_iter().find(|at| *at >= now)) {
                return Some(at);
            }
            continue;
        }
        let before = BEFORE.captures(rest);
        if let Some(parts) = &before {
            rest = &rest[parts[0].len()..];
        }
        let Some(parts) = TIME.captures(rest) else { continue };
        rest = &rest[parts[0].len()..];
        if rest.starts_with(|c: char| c.is_alphanumeric() || matches!(c, '_' | ':')) {
            continue;
        }
        let Some(time) = time(&parts) else { continue };
        let mut zone = suffix(rest);
        if let Suffix::Known(_, length) = zone {
            rest = &rest[length..];
        }
        let after = if before.is_none() { AFTER.captures(rest) } else { None };
        if let Some(parts) = &after
            && matches!(zone, Suffix::None)
            && !parts[0].contains(['\r', '\n'])
        {
            zone = suffix(&rest[parts[0].len()..]);
        }
        let zone = match zone {
            Suffix::Known(zone, _) => zone,
            Suffix::Unknown => continue,
            Suffix::None => local,
        };
        let date = before.as_ref().or(after.as_ref()).and_then(|parts| day(&parts[1]));
        if let Some(at) = next(now, time, date, zone) {
            return Some(at);
        }
    }
    None
}
