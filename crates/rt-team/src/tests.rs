use crate::{discussion::*, roster::add, staffing::*, templates::*};
use rt_protocol::*;
fn peers() -> Vec<MemberRecord> {
    let mut peers = vec![];
    for seat in presets().unwrap().remove(4).members {
        add("main", &mut peers, seat, &rt_providers::ProviderRegistry::with_builtins()).unwrap();
    }
    peers
}
#[test]
fn all_presets() {
    let items = presets().unwrap();
    assert_eq!(items.len(), 13);
    for item in items {
        Preset::parse(&item.export().unwrap()).unwrap();
    }
}
#[test]
fn diversity() {
    let mut members = peers();
    members[0].runtime = "claude".into();
    let selection = choose_study_seats(&members, &Quotas::new(), (TaskKind::Review, 2), &[]).unwrap();
    assert!(selection.participants.contains(&members[1].who));
}
#[test]
fn reserve() {
    let members = peers();
    let quotas = members
        .iter()
        .map(|peer| (peer.who.clone(), QuotaReading { remaining_percent: 26., reset_at_ms: None }))
        .collect();
    assert!(choose_study_seats(&members, &quotas, (TaskKind::Design, 2), &[]).is_err());
}
#[test]
fn routing() {
    let members = peers();
    let mut event = BoardEvent {
        seq: 1,
        op: "say".into(),
        who: "用户".into(),
        body: format!("@{} 大家", members[0].who),
        task: None,
        at: String::new(),
    };
    assert_eq!(route_discussion_event(&event, &members, &[], &[]), [members[0].who.clone()]);
    let mut turns = TurnTracker::default();
    for _ in 0..4 {
        assert!(turns.reserve(&event))
    }
    assert!(!turns.reserve(&event));
    event.seq += 1;
    event.who = "成员".into();
    assert!(!turns.reserve(&event));
}
