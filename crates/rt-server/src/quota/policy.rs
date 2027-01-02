//! Decides when waiting work goes on. The clock and the jitter are parameters.
use rt_protocol::{QuotaLimit, WaitState};

const MINUTE: i64 = 60_000;
/// Later resets, such as most weekly ones, wait for a click.
pub const LONGEST_MS: i64 = 6 * 60 * MINUTE;
/// Providers round their reset times.
const MARGIN_MS: i64 = MINUTE;
pub const JITTER_MS: i64 = 30_000;
const BACKOFF_MS: [i64; 3] = [15 * MINUTE, 30 * MINUTE, 60 * MINUTE];

#[derive(Debug, PartialEq)]
pub struct Schedule {
    pub state: WaitState,
    /// `None` when only the user can go on.
    pub resume_at_ms: Option<i64>,
    pub reason: &'static str,
}

/// The number of waits in a row without progress, including the one that starts now. A probe that
/// another room runs says nothing about this work, so it does not count.
pub fn count(previous: u32, progressed: bool, probed_elsewhere: bool) -> u32 {
    match (progressed, probed_elsewhere) {
        (true, _) => 1,
        (_, true) => previous.max(1),
        _ => previous.saturating_add(1),
    }
}

/// `sleep_until` is when the account accepts calls again. An earlier attempt would only be refused.
pub fn schedule(
    limit: &QuotaLimit,
    sleep_until: Option<i64>,
    waits: u32,
    auto: bool,
    now: i64,
    jitter: i64,
) -> Schedule {
    let stay = |state, reason| Schedule { state, resume_at_ms: None, reason };
    if limit.billing {
        return stay(WaitState::NeedsUser, "余额不足，需要你处理");
    }
    if waits as usize > BACKOFF_MS.len() {
        return stay(WaitState::NeedsUser, "已连续等待 3 次，仍没有进展");
    }
    if !auto {
        return stay(WaitState::Waiting, "自动继续已关闭");
    }
    let at = match limit.reset_at_ms {
        Some(reset) if reset - now > LONGEST_MS => {
            return stay(WaitState::Waiting, "恢复时间超过 6 小时，届时请手动继续");
        }
        Some(reset) => reset.max(now) + MARGIN_MS + jitter,
        None => {
            let pause = BACKOFF_MS[(waits.max(1) - 1) as usize];
            (now + pause).max(sleep_until.unwrap_or(now))
        }
    };
    Schedule { state: WaitState::Waiting, resume_at_ms: Some(at), reason: "" }
}

#[cfg(test)]
mod tests {
    use super::*;
    const HOUR: i64 = 60 * MINUTE;
    fn at(reset: Option<i64>, waits: u32) -> Schedule {
        let limit = QuotaLimit { reset_at_ms: reset, ..Default::default() };
        schedule(&limit, None, waits, true, 1000, 7)
    }

    #[test]
    fn known_resets_wait_up_to_six_hours() {
        assert_eq!(at(Some(HOUR), 1).resume_at_ms, Some(HOUR + MINUTE + 7));
        assert_eq!(at(Some(0), 1).resume_at_ms, Some(1000 + MINUTE + 7));
        assert!(at(Some(1000 + LONGEST_MS), 1).resume_at_ms.is_some());
        let late = at(Some(1001 + LONGEST_MS), 1);
        assert_eq!((late.state, late.resume_at_ms), (WaitState::Waiting, None));
    }
    #[test]
    fn unknown_resets_back_off_three_times() {
        for (waits, minutes) in [(1, 15), (2, 30), (3, 60)] {
            assert_eq!(at(None, waits).resume_at_ms, Some(1000 + minutes * MINUTE));
        }
        for reset in [None, Some(HOUR)] {
            assert_eq!(at(reset, 4).state, WaitState::NeedsUser);
        }
        let limit = QuotaLimit::default();
        assert_eq!(schedule(&limit, Some(HOUR), 1, true, 0, 0).resume_at_ms, Some(HOUR));
    }
    #[test]
    fn billing_and_setting_stop_automatic_work() {
        let billing = QuotaLimit { billing: true, ..Default::default() };
        assert_eq!(schedule(&billing, None, 1, true, 0, 0).state, WaitState::NeedsUser);
        let off = schedule(&QuotaLimit::default(), None, 1, false, 0, 0);
        assert_eq!((off.state, off.resume_at_ms), (WaitState::Waiting, None));
    }
    #[test]
    fn progress_resets_the_count() {
        assert_eq!(count(3, true, false), 1);
        assert_eq!(count(2, false, false), 3);
        assert_eq!(count(2, false, true), 2);
        assert_eq!(count(0, false, true), 1);
    }
}
