use crate::{balance::*, granularity, scheduler::*, task_profile::*};
use rt_protocol::*;
use rt_providers::config::Configs;
use serde_json::json;

fn member(name: &str) -> MemberRecord {
    serde_json::from_value(
        json!({"who":name,"provider":name,"runtime":name,"room":"main","role":"engineer","model":name}),
    )
    .unwrap()
}
fn graph(count: usize, mixed: bool) -> PlanGraphSpec {
    let tasks: Vec<_> = (0..count)
        .map(|i| {
            let light = mixed && i % 3 == 2;
            let files = if light {
                vec![format!("tests/t{i}.rs")]
            } else {
                vec![format!("src/a{i}.rs"), format!("src/b{i}.rs"), format!("src/c{i}.rs")]
            };
            json!({"id":format!("t{i}"),"files":files,"title":"task","acceptance":"ok",
 "checks":[{"name":"test","expect":"new","script":"字".repeat(if light{300}else{700})}]})
        })
        .collect();
    serde_json::from_value(json!({"goal":"test","tasks":tasks})).unwrap()
}
#[test]
fn three_accounts_share_twenty_three_tasks() {
    let members = ["claude", "codex", "agy"].map(member);
    for mixed in [false, true] {
        let spec = graph(23, mixed);
        let draft = [Work::new(&members[0], None, false)];
        let run = || forecast_with_history(&spec, &members, &Quotas::new(), &Configs::new(), &draft).unwrap();
        let a = run();
        assert_eq!(a.planned, run().planned);
        let get = |who: &str| a.planned.iter().find(|s| s.who == who).unwrap();
        assert!(get("codex").implemented < 23 && get("claude").implemented > 0);
        assert_eq!(a.planned.iter().map(|s| s.reviewed).sum::<u32>(), 23);
        assert_eq!(a.planned.iter().map(|s| s.implemented).sum::<u32>(), 23);
        assert_eq!(get("claude").drafted, 1);
        if mixed {
            assert!(get("agy").implemented > 0, "{:?}", a.planned);
        } else {
            assert_eq!(get("agy").implemented, 0);
            assert!((1..=12).contains(&get("agy").reviewed));
        }
        assert_eq!(a.planned.iter().map(|s| s.share).sum::<u32>(), 100);
        if !mixed {
            assert_eq!(
                (get("codex").implemented, get("claude").implemented, get("agy").reviewed),
                (16, 7, 12)
            );
        }
    }
}
#[test]
fn classes_weights_and_repartition() {
    let mut g = graph(1, false);
    let f = Features::new(&g.tasks[0]);
    assert_eq!((f.size, f.class, f.gap()), (Size::M, WorkClass::Core, 25));
    assert_eq!(cost(&member("codex"), f.kind(), f.weight), 1184);
    assert_eq!(cost(&member("claude"), TaskKind::Review, f.weight), 496);
    for (path, class) in [
        ("README.mdx", WorkClass::Docs),
        ("tool.test.ts", WorkClass::Tests),
        ("View.swift", WorkClass::Interface),
        ("app.json", WorkClass::Configuration),
        ("bridge/app.ts", WorkClass::Integration),
    ] {
        g.tasks[0].files = vec![path.into()];
        assert_eq!(Features::new(&g.tasks[0]).class, class);
    }
    for path in [
        "package.json",
        "Cargo.lock",
        ".github/workflows/test.yml",
        "deploy/view.css",
        "auth/view.tsx",
    ] {
        g.tasks[0].files = vec![path.into()];
        let f = Features::new(&g.tasks[0]);
        assert_eq!((f.class, f.gap()), (WorkClass::Core, 15));
    }
    g.tasks[0].files = (0..5).map(|i| i.to_string()).collect();
    assert!(!granularity::warnings(&g).is_empty());
    let mut new = g.clone();
    new.tasks[0].checks.clear();
    assert!(!granularity::preserves(&g, &new));
    new = g.clone();
    new.tasks[0].files.push("extra".into());
    assert!(!granularity::preserves(&g, &new));
    assert!(granularity::preserves(&g, &g));
}
#[test]
fn long_drafts_are_merged_but_not_split() {
    let mut g = graph(20, false);
    g.tasks[0].files = (0..5).map(|i| i.to_string()).collect();
    assert_eq!(granularity::warnings(&g).len(), 1);
    assert!(granularity::resize_reasons(&g).is_empty());
    for task in &mut g.tasks[1..] {
        task.files.truncate(1);
    }
    assert_eq!(granularity::warnings(&g).len(), 2);
    let reasons = granularity::resize_reasons(&g);
    assert!(matches!(&reasons[..], [only] if only.starts_with("小任务过多：t1、")));
    g.tasks.truncate(19);
    assert_eq!(granularity::resize_reasons(&g), granularity::warnings(&g));
}
#[test]
fn ledger_groups_accounts_and_counts_each_reviewed_task_once() {
    let g = graph(1, false);
    let m = member("claude");
    let mut twin = m.clone();
    twin.who = "other".into();
    let mut work = Work::new(&m, Some(Features::new(&g.tasks[0])), true);
    let pause = json!({"state":"interrupted","work":[work]});
    work.verdict = Some("DISPUTE".into());
    let rows = [json!({"id":"t0","reviewer":m.who,"attempts":[pause,{"work":[work,work]}]})];
    let ledger = Ledger::derive(&[], &rows, &g, &[]);
    assert_eq!(ledger.pressure(&twin, true).0, 3 * 496);
    assert_eq!(ledger.shares()[0].reviewed, 1);
    assert_eq!(ledger.reviews, 1);
}

#[test]
fn pressure_cannot_override_risk_or_company() {
    let mut members = ["claude", "codex", "agy"].map(member);
    let mut g = graph(1, false);
    g.tasks[0].files = vec![".github/workflows/test.yml".into()];
    let f = Features::new(&g.tasks[0]);
    let mut ledger = Ledger::default();
    for _ in 0..50 {
        for m in &members[..2] {
            ledger.add("x", &Work::new(m, Some(f), false));
        }
    }
    let terms = Terms {
        quotas: &Quotas::new(),
        configs: &Configs::new(),
        ledger: &ledger,
        features: Some(f),
        started: true,
    };
    let Choice::Ready(m) = terms.pick(&members, TaskKind::Implement, None, None) else {
        panic!()
    };
    assert_ne!(m.who, "agy");
    let author = members[0].clone();
    members[1].health = MemberHealth::Cooldown;
    members[2].excluded = true;
    let mut same = author.clone();
    same.who = "other".into();
    members[0] = same;
    assert!(matches!(
        terms.pick(&members, TaskKind::Review, Some(&author), Some("other")),
        Choice::Resting(_)
    ));
    g.tasks[0].owner = "agy".into();
    assert_eq!(
        worker_for(&["codex", "agy"].map(member), &Quotas::new(), &g.tasks[0], true)
            .unwrap()
            .who,
        "agy"
    );
}
