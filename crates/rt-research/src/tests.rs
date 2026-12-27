use crate::{engine::*, prompt_budget::*, workflows};
use rt_protocol::{StudyPhase::*, WorkflowMode::*, *};
fn document(body: &str) -> PublishedDocument {
    PublishedDocument { label: "A".into(), who: "作者".into(), body: body.into() }
}
#[test]
fn blind() {
    let docs = [document("正文")];
    assert!(anonymous("answer", &docs, Review, "作者").is_empty());
    let payload = anonymous("answer", &docs, Review, "他人");
    assert!(!format!("{payload:?}").contains("作者"));
    assert_eq!(payload["answer A"], "正文");
}
#[test]
fn phases() {
    assert_eq!(advance(Review, Auto, &[document("[OK]")]), Summary);
    assert_eq!(advance(Review, Full, &[document("[OK]")]), Verify);
    assert_eq!(advance(Review, Auto, &[document("[DISPUTE]")]), Verify);
    assert_eq!(advance(Review, Auto, &[document("存疑")]), Verify);
}
#[test]
fn unicode() {
    let inputs = Materials::from([
        ("A".into(), format!("开头{}末尾", "🍎\n".repeat(30000))),
        ("B".into(), "短文".into()),
    ]);
    let text = fit("完整问题", &inputs, 32).unwrap();
    assert!(text.len() <= 32768);
    for needle in ["开头", "末尾", "短文", "完整问题"] {
        assert!(text.contains(needle))
    }
}
#[test]
fn workflow_crud() -> rt_infra::Result<()> {
    let dir = tempfile::tempdir()?;
    let repo = rt_infra::StateRepo::open(dir.path())?;
    let mut item = workflows::builtins().remove(0);
    item.builtin = false;
    item.name = "自定义".into();
    item.id = "custom".into();
    workflows::save(&repo, "one", item)?;
    assert_eq!(workflows::list(&repo, "two")?.len(), 4);
    workflows::delete(&repo, "one", "custom")?;
    assert!(repo.load_workflows("one")?.is_empty());
    Ok(())
}

#[tokio::test]
async fn skipping_failed_seat_marks_summary() -> rt_infra::Result<()> {
    use crate::runner::{Control, run};
    use tokio::sync::mpsc;
    let mut study = Study {
        room: "main".into(),
        round: "1".into(),
        question: "测试".into(),
        phase: Answer,
        mode: Quick,
        participants: vec!["甲".into(), "乙".into()],
        editor: "甲".into(),
        budget: 32,
        recover: false,
        source: None,
        rationale: String::new(),
        failed: vec![],
        incomplete: false,
        materials: Materials::new(),
        published: vec![],
    };
    let (sender, commands) = mpsc::channel(10);
    let call = |name: String, _prompt: String, _phase| async move {
        rt_infra::ensure!(name != "乙", "失败");
        Ok("报告".to_string())
    };
    let sent = std::cell::Cell::new(false);
    let result = run(&mut study, commands, call, |state, _| {
        if !state.failed.is_empty() && !sent.replace(true) {
            sender.try_send(Control::Skip("乙".into())).unwrap();
        }
        Ok(())
    });
    tokio::time::timeout(std::time::Duration::from_secs(2), result).await??;
    assert_eq!(study.phase, Done);
    assert_eq!(study.published.len(), 2);
    assert!(study.published[1].documents[0].body.starts_with(SKIPPED));
    Ok(())
}
