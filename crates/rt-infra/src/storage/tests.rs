use super::*;
use rt_protocol::{TaskBoardOp::*, *};
#[test]
fn ownership() -> crate::Result<()> {
    let dir = tempfile::tempdir()?;
    let repo = RoomsRepo::open(dir.path())?;
    let id = repo.create_task("room", "用户", "测试")?;
    let act = |who, op| repo.transition_task("room", who, id, op, "证据");
    act("甲", Claim)?;
    assert!(act("乙", Release).is_err());
    act("甲", Submit)?;
    assert!(act("甲", Approve).is_err());
    act("乙", Reject)?;
    act("用户", Reclaim)?;
    act("乙", Claim)?;
    act("乙", Submit)?;
    act("甲", Approve)?;
    let board = repo.read_board("room", 0)?;
    assert_eq!(board.events.len(), 8);
    assert_eq!(board.tasks[0].state, "done");
    Ok(())
}
#[test]
fn atomic_stage() -> crate::Result<()> {
    let dir = tempfile::tempdir()?;
    let repo = RoomsRepo::open(dir.path())?;
    let seats = ["甲".into(), "乙".into()];
    let mut report = Report {
        room: "main".into(),
        round: "1".into(),
        phase: "answer".into(),
        source: None,
        question: "问题".into(),
        documents: vec![],
    };
    for name in &seats {
        assert!(repo.publish_research_batch(&report, &seats, seats.len()).is_err());
        report.documents.push(PublishedDocument {
            label: String::new(),
            who: name.clone(),
            body: "好".into(),
        });
    }
    for _ in 0..2 {
        repo.publish_research_batch(&report, &seats, seats.len())?;
    }
    assert_eq!(repo.read_board("main", 0)?.events.len(), 3);
    assert_eq!(repo.list_reports("main", None)?[0].documents[1].label, "B");
    Ok(())
}
#[test]
fn release_allows_immediate_restart_and_protects_new_owner() -> crate::Result<()> {
    let dir = tempfile::tempdir()?;
    let first = StateRepo::open(dir.path())?;
    let next = StateRepo::open(dir.path())?;
    first.acquire_lease("first", 100, 6000)?;
    assert!(next.acquire_lease("next", 100, 6000).is_err());
    first.release_lease("first")?;
    next.acquire_lease("next", 100, 6000)?;
    first.release_lease("first")?;
    assert_eq!(next.lease()?.unwrap().owner, "next");
    Ok(())
}

#[test]
fn state() -> crate::Result<()> {
    assert_eq!(crate::workspace::project_room_id("abc"), "proj_ba7816bf8f01cfea414140de");
    let dir = tempfile::tempdir()?;
    let repo = StateRepo::open(dir.path())?;
    let path = dir.path().to_str().unwrap();
    let room = repo.register_project(path)?;
    assert_eq!(repo.get_project_path(&room)?.as_deref(), Some(path));
    repo.acquire_lease("one", 0, 10)?;
    assert!(repo.acquire_lease("two", 1, 10).is_err());
    repo.acquire_lease("two", 10, 10)?;
    repo.save_plan_state(&room, 7)?;
    assert_eq!(repo.load_plan_state::<usize>(&room)?, Some(7));
    Ok(())
}
