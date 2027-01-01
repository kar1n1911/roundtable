use super::*;
#[test]
fn downstream_closure_does_not_depend_on_storage_order() {
    let mut s = initial("test".into(), CharterSpec::default(), vec![]);
    for (name, deps) in [
        ("end", vec!["mid"]),
        ("sibling", vec!["root"]),
        ("mid", vec!["edit"]),
        ("edit", vec!["root"]),
        ("root", vec![]),
    ] {
        s.work_items.push(WorkItem::new(
            "WorkItem",
            name,
            WorkItemSpec {
                deps: deps.into_iter().map(String::from).collect(),
                ..Default::default()
            },
            WorkItemStatus {
                phase: "Integrated".into(),
                final_markdown: name.into(),
                ..Default::default()
            },
        ));
    }
    let revision = Revision {
        kind: "work_item".into(),
        id: "edit".into(),
        instruction: "check".into(),
        baseline: serde_json::Value::Null,
        index: 3,
    };
    let original = s.work_items.clone();
    revision.reset_work(&mut s);
    for i in [0, 2, 3] {
        let item = &s.work_items[i];
        assert_eq!(item.meta.generation, 2);
        assert!(item.status.final_markdown.is_empty());
        assert_eq!(item.status.phase, "Open");
    }
    assert_eq!(s.work_items[1], original[1]);
    assert_eq!(s.work_items[4], original[4]);
}

#[test]
fn unfinished_and_disputed_roots_reset_their_shared_descendants() -> Result<()> {
    let mut s = initial("test".into(), CharterSpec::default(), vec![]);
    for (name, deps) in [
        ("leaf", vec!["left", "right"]),
        ("left", vec![]),
        ("right", vec![]),
        ("other", vec![]),
    ] {
        s.work_items.push(WorkItem::new(
            "WorkItem",
            name,
            WorkItemSpec {
                deps: deps.into_iter().map(String::from).collect(),
                ..Default::default()
            },
            WorkItemStatus {
                phase: "Integrated".into(),
                ..Default::default()
            },
        ));
    }
    s.work_items[1].status.phase = "InProgress".into();
    s.work_items[2].status.attempts.push(WorkAttempt {
        review: Some(WorkReview {
            verdict: "DISPUTE".into(),
            critique: "缺少证据".into(),
            ..Default::default()
        }),
        ..Default::default()
    });
    let before = s.work_items.clone();
    let revision = Revision {
        kind: "unpassed".into(),
        id: "work_items".into(),
        instruction: "改进".into(),
        baseline: unpassed_baselines(&s)?,
        index: 0,
    };
    revision.reset(&mut s)?;
    for (i, w) in s.work_items.iter().take(3).enumerate() {
        assert_eq!(w.status.phase, "Open");
        assert_eq!(w.meta.generation, 2);
        assert_eq!(w.spec.contract.contains("改进"), i != 0);
    }
    assert_eq!(s.work_items[3], before[3]);
    Ok(())
}
