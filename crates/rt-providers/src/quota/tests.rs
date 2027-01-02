mod classes;
#[cfg(unix)]
mod cli;
mod gate;
mod times;

#[test]
fn notice_names_the_day_only_when_needed() {
    use chrono::TimeZone;
    let now = chrono_tz::Asia::Shanghai.with_ymd_and_hms(2027, 1, 2, 14, 0, 0).unwrap();
    let notice = |reset_at_ms, billing| {
        super::notice(&rt_protocol::QuotaLimit { reset_at_ms, billing, ..Default::default() }, now)
    };
    let hours = |count: i64| Some(now.timestamp_millis() + count * 3_600_000);
    assert_eq!(notice(hours(1), false), "额度不足，约 15:00 恢复");
    assert_eq!(notice(hours(20), false), "额度不足，约 1 月 3 日 10:00 恢复");
    for unknown in [None, hours(-1)] {
        assert_eq!(notice(unknown, false), "额度不足，没有给出恢复时间，请稍后再试");
    }
    assert!(notice(hours(1), true).contains("充值"));
}
