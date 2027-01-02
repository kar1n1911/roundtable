use crate::{
    checkpoint::{Resting, StudyCheckpoint},
    engine::*,
    prompt_budget::*,
    runner::{Control, Ended, run},
    workflows,
};
use rt_protocol::{StudyPhase::*, WorkflowMode::*, *};
use rt_providers::quota::QuotaExhausted;
use tokio::sync::mpsc;
fn document(body: &str) -> PublishedDocument {
    PublishedDocument {
        label: "A".into(),
        who: "作者".into(),
        body: body.into(),
    }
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

fn study(names: &[&str], mode: WorkflowMode) -> Study {
    let names: Vec<String> = names.iter().map(|name| name.to_string()).collect();
    Study {
        room: "main".into(),
        round: "1".into(),
        question: "测试".into(),
        phase: Answer,
        mode,
        editor: names[0].clone(),
        roster: names.clone(),
        participants: names,
        budget: 32,
        recover: false,
        source: None,
        rationale: String::new(),
        failed: vec![],
        reasons: Default::default(),
        incomplete: false,
        materials: Materials::new(),
        published: vec![],
        answers: Materials::new(),
        resting: vec![],
    }
}
const LIMIT: std::time::Duration = std::time::Duration::from_secs(2);

#[tokio::test]
async fn skipping_failed_seat_marks_summary() -> rt_infra::Result<()> {
    let mut study = study(&["甲", "乙"], Quick);
    let (sender, commands) = mpsc::channel(10);
    let call = |name: String, _prompt: String, _phase| async move {
        rt_infra::ensure!(name != "乙", "失败");
        Ok("报告".to_string())
    };
    let sent = std::cell::Cell::new(false);
    let cancel = Default::default();
    let result = run(&mut study, commands, &cancel, call, |state, _| {
        if !state.failed.is_empty() && !sent.replace(true) {
            sender.try_send(Control::Skip("乙".into())).unwrap();
        }
        Ok(())
    });
    assert_eq!(tokio::time::timeout(LIMIT, result).await??, Ended::Finished);
    assert_eq!(study.phase, Done);
    assert_eq!(study.published.len(), 2);
    assert!(study.published[1].documents[0].body.starts_with(SKIPPED));
    Ok(())
}

#[tokio::test]
async fn resting_seat_waits_until_the_others_are_saved() -> rt_infra::Result<()> {
    let mut first = study(&["甲", "乙", "丙"], Quick);
    let (_sender, commands) = mpsc::channel(1);
    let call = |name: String, _prompt: String, _phase| async move {
        if name == "乙" {
            return Err(QuotaExhausted::new(Default::default(), "private").into());
        }
        tokio::task::yield_now().await;
        Ok(format!("{name} 的独立观点"))
    };
    let saved = std::cell::RefCell::new(vec![]);
    let cancel = Default::default();
    let result = run(&mut first, commands, &cancel, call, |state, report| {
        assert!(report.is_none());
        let public = serde_json::to_string(state)?;
        assert!(!public.contains("观点") && !public.contains("answers"), "{public}");
        saved.borrow_mut().push((state.answers.len(), state.checkpoint()));
        Ok(())
    });
    assert_eq!(tokio::time::timeout(LIMIT, result).await??, Ended::Waiting);
    let mut counts: Vec<_> = saved.borrow().iter().map(|row| row.0).collect();
    counts.dedup();
    assert_eq!(counts, [0, 1, 2]);

    let last = saved.borrow().last().unwrap().1.clone();
    assert!(!last.to_string().contains("private"));
    let saved: StudyCheckpoint = serde_json::from_value(last)?;
    let mut study = saved.restore(vec![])?;
    assert_eq!(
        (study.phase, study.answers.len(), study.missing().len()),
        (Answer, 2, 0)
    );
    assert!(study.retry("乙"));
    assert_eq!(study.missing(), ["乙"]);
    assert!(!study.prompt("乙")?.contains("观点"));
    Ok(())
}

#[test]
fn stage_published_before_a_crash_is_not_repeated() -> rt_infra::Result<()> {
    let mut study = study(&["甲", "乙"], Full);
    study.answers = Materials::from([("甲".into(), "一".into()), ("乙".into(), "二".into())]);
    let saved = || serde_json::from_value::<StudyCheckpoint>(study.checkpoint());
    let restored = saved()?.restore(vec![study.report()])?;
    assert_eq!((restored.phase, restored.published.len()), (Review, 1));
    assert_eq!(restored.missing().len(), 2);

    let unknown = serde_json::from_value::<StudyCheckpoint>(restored.checkpoint())?;
    assert!(unknown.restore(vec![]).is_err());
    Ok(())
}

#[test]
fn replacement_has_its_own_identity() -> rt_infra::Result<()> {
    let mut study = study(&["甲", "乙", "丙"], Auto);
    study.answers = Materials::from([("甲".into(), "一".into()), ("丙".into(), "三".into())]);
    study.resting = vec![Resting::new("乙".into(), &QuotaExhausted::new(Default::default(), ""))];
    assert!(study.replace("乙", "甲").is_err() && study.replace("丙", "丁").is_err());
    study.replace("乙", "丁")?;
    assert_eq!(study.participants, ["甲", "丁", "丙"]);
    assert_eq!(study.missing(), ["丁"]);
    study.answers.insert("丁".into(), "四".into());
    let report = study.report();
    let labels: Vec<_> = report
        .documents
        .iter()
        .map(|doc| (doc.who.as_str(), doc.label.as_str()))
        .collect();
    assert_eq!(labels, [("甲", "A"), ("丁", "D"), ("丙", "C")]);
    Ok(())
}

#[tokio::test]
async fn incomplete_answer_never_reaches_a_report()->rt_infra::Result<()>{
    use rt_providers::{Gap,IncompleteReply};
    use std::sync::{Arc,atomic::{AtomicUsize,Ordering}};
    for recover in [false,true]{
        let mut s=study(&["甲","乙"],Quick);
        s.recover=recover;
        let count=Arc::new(AtomicUsize::new(0));
        let n=count.clone();
        let call=move |name:String,prompt:String,_phase|{
            let n=n.clone();
            async move{
                let payload:serde_json::Value=serde_json::from_str(&prompt)?;
                if name=="乙"{
                    let i=n.fetch_add(1,Ordering::Relaxed);
                    assert_eq!(payload["question"].as_str().unwrap().contains("不要调用终端"),i>0);
                    assert!(!prompt.contains("甲的独立答卷"));
                    return Err(IncompleteReply(Gap::CommandDenied).into());
                }
                Ok("甲的独立答卷".into())
            }
        };
        let (tx,rx)=mpsc::channel(4);
        let token=Default::default();
        let result=run(&mut s,rx,&token,call,|s,_|{
            if !s.failed.is_empty(){
                assert!(!s.answers.contains_key("乙"));
                let check:StudyCheckpoint=serde_json::from_value(s.checkpoint())?;
                let mut restored=check.restore(vec![])?;
                assert_eq!(restored.reasons["乙"],"命令请求被拒绝，没有交出终稿");
                assert!(restored.retry("乙") && restored.reasons.is_empty());
                tx.try_send(Control::Skip("乙".into())).unwrap();
            }
            Ok(())
        });
        assert_eq!(tokio::time::timeout(LIMIT,result).await??,Ended::Finished);
        assert!(s.reasons.is_empty());
        assert_eq!(count.load(Ordering::Relaxed),if recover{3}else{2});
    }
    Ok(())
}
