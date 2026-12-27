//! Text of the tray menu: running studies, plans waiting for approval and the next quota reset.

use chrono::{DateTime, Local, TimeZone};
use rt_protocol::RoomSnapshot;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TraySummary {
    pub studies_in_flight: usize,
    pub plans_awaiting_approval: usize,
    /// Earliest time, in epoch milliseconds, at which a cooling-down seat has quota again.
    pub next_quota_reset_ms: Option<i64>,
}

impl TraySummary {
    pub fn from_snapshots(snapshots: &[RoomSnapshot], now_ms: i64) -> Self {
        let studies_in_flight = snapshots
            .iter()
            .filter(|snapshot| {
                snapshot
                    .active_study_phase
                    .is_some_and(|phase| phase.is_active())
            })
            .count();
        let plans_awaiting_approval = snapshots
            .iter()
            .filter(|snapshot| has_draft_plan(snapshot))
            .count();
        let next_quota_reset_ms = snapshots
            .iter()
            .flat_map(|snapshot| &snapshot.peers)
            .filter_map(|member| member.sleep_until)
            .filter(|reset_ms| *reset_ms > now_ms)
            .min();
        Self {
            studies_in_flight,
            plans_awaiting_approval,
            next_quota_reset_ms,
        }
    }

    /// One line per menu entry, always three so the menu keeps its shape.
    pub fn menu_lines(&self) -> [String; 3] {
        [
            format!("进行中的研究 · {}", self.studies_in_flight),
            format!("待批准的计划 · {}", self.plans_awaiting_approval),
            self.quota_line(&Local, Local::now()),
        ]
    }

    fn quota_line<Zone: TimeZone>(&self, zone: &Zone, now: DateTime<Zone>) -> String
    where
        Zone::Offset: std::fmt::Display,
    {
        let reset = self
            .next_quota_reset_ms
            .and_then(|reset_ms| zone.timestamp_millis_opt(reset_ms).single());
        match reset {
            None => "额度 · 没有等待重置的成员".to_owned(),
            Some(time) if time.date_naive() == now.date_naive() => {
                format!("额度重置 · {}", time.format("%H:%M"))
            }
            Some(time) => format!("额度重置 · {}", time.format("%-m月%-d日 %H:%M")),
        }
    }
}

fn has_draft_plan(snapshot: &RoomSnapshot) -> bool {
    snapshot
        .metadata
        .get("plan")
        .is_some_and(|plan| plan["status"] == "draft")
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use serde_json::json;

    fn snapshot(details: serde_json::Value) -> RoomSnapshot {
        let mut value = json!({
            "room": "main", "online": true, "permission": "read", "project": null,
            "peers": [], "events": [], "tasks": [], "cursor": 0
        });
        for (key, detail) in details.as_object().expect("object") {
            value[key] = detail.clone();
        }
        serde_json::from_value(value).expect("valid snapshot")
    }

    fn member(sleep_until: i64) -> serde_json::Value {
        json!({
            "room": "main", "who": "claude", "provider": "claude", "runtime": "claude",
            "role": "reviewer", "model": "", "sleepUntil": sleep_until
        })
    }

    #[test]
    fn counts_active_studies_and_draft_plans() {
        let rooms = [
            snapshot(json!({"activeStudyPhase": "review"})),
            snapshot(
                json!({"activeStudyPhase": "done", "metadata": {"plan": {"status": "draft"}}}),
            ),
            snapshot(json!({"metadata": {"plan": {"status": "running"}}})),
        ];
        let summary = TraySummary::from_snapshots(&rooms, 0);
        assert_eq!(summary.studies_in_flight, 1);
        assert_eq!(summary.plans_awaiting_approval, 1);
    }

    #[test]
    fn picks_the_earliest_reset_still_ahead() {
        let rooms = [snapshot(
            json!({"peers": [member(50), member(300), member(200)]}),
        )];
        let summary = TraySummary::from_snapshots(&rooms, 100);
        assert_eq!(summary.next_quota_reset_ms, Some(200));
    }

    #[test]
    fn shows_the_date_only_for_another_day() {
        let now = Utc.with_ymd_and_hms(2026, 12, 27, 9, 0, 0).unwrap();
        let line_for = |reset: DateTime<Utc>| {
            let summary = TraySummary {
                next_quota_reset_ms: Some(reset.timestamp_millis()),
                ..Default::default()
            };
            summary.quota_line(&Utc, now)
        };
        let today = Utc.with_ymd_and_hms(2026, 12, 27, 14, 5, 0).unwrap();
        let later = Utc.with_ymd_and_hms(2026, 12, 30, 8, 0, 0).unwrap();
        assert_eq!(line_for(today), "额度重置 · 14:05");
        assert_eq!(line_for(later), "额度重置 · 12月30日 08:00");
    }
}
