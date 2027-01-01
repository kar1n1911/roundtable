use crate::{sandbox::*, scheduler::*, schema::*};
use rt_protocol::*;
use serde_json::json;
fn graph() -> PlanGraphSpec {
    serde_json::from_value(json!({"goal":"test","tasks":[
    {"id":"one","title":"first","acceptance":"ok","files":["src/a"]},
    {"id":"two","title":"second","acceptance":"ok","files":["b"],"inputs":["src/a"]}
    ]}))
    .unwrap()
}
#[test]
fn overlap_and_cycle() {
    let root = tempfile::tempdir().unwrap();
    let mut draft = graph();
    assert!(validate(root.path(), &mut draft, false).is_err());
    validate(root.path(), &mut draft, true).unwrap();
    assert_eq!(draft.tasks[1].deps, ["one"]);
    draft.tasks[0].deps.push("two".into());
    assert!(validate(root.path(), &mut draft, true).is_err());
}
#[test]
fn paths() {
    let dir = tempfile::tempdir().unwrap();
    for path in ["a/../b", "/a", ".git/config", "a/.env.local", "a/.roundtable-checks/a", "C:/dir", "a\\b"]
    {
        assert!(safe_path(dir.path(), path).is_err(), "{path}");
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.path(), dir.path().join("link")).unwrap();
        assert!(safe_path(dir.path(), "link/a").is_err());
    }
}
#[test]
fn bounds() -> rt_infra::Result<()> {
    let dir = tempfile::tempdir()?;
    std::fs::write(dir.path().join("input"), "abc")?;
    let copy = Sandbox::export(dir.path(), &["input".into()])?;
    std::fs::write(copy.root.join("input"), "xyz")?;
    assert!(copy.verify(&["output".into()]).is_err());
    Ok(())
}
#[test]
fn quotas_and_reviewer() {
    assert!(
        !allowed(12., 3., true)
            && allowed(13., 3., true)
            && !allowed(26., 3., false)
            && allowed(90., 80., false)
    );
    let members: Vec<MemberRecord> = ["claude", "claude", "codex"]
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let member = json!({
                "room":"main","who":index.to_string(),"runtime":name,
                "provider":name,"role":"engineer","model":""
            });
            serde_json::from_value(member).unwrap()
        })
        .collect();
    assert_eq!(
        assign(&members, &Quotas::new(), TaskKind::Review, Some(&members[0]), true).unwrap().who,
        "2"
    );
    assert!(forecast(&graph(), &members, &Quotas::new()).unwrap().minutes > 0.);
}
#[tokio::test]
async fn contracts() -> rt_infra::Result<()> {
    let dir = tempfile::tempdir()?;
    let check = ContractCheck {
        name: "added".into(),
        expect: CheckExpectation::New,
        script: "import {existsSync} from 'node:fs'; if(!existsSync('new'))process.exit(1)".into(),
    };
    let checks = [check];
    let cancel = Default::default();
    crate::gates::contracts(dir.path(), &checks, true, &cancel).await?;
    std::fs::write(dir.path().join("new"), "ok")?;
    crate::gates::contracts(dir.path(), &checks, false, &cancel).await?;
    assert!(crate::gates::contracts(dir.path(), &checks, true, &cancel).await.is_err());
    Ok(())
}
#[test]
fn coordination_requires_a_new_draft() -> rt_infra::Result<()> {
    use crate::collaboration::*;
    let mut messages = Coordination::default();
    let dir = tempfile::tempdir()?;
    let initial = graph();
    messages.submit("one", Request::Ask { to: "two".into(), question: "接口？".into() })?;
    assert_eq!(messages.questions_for("two"), [("one", "接口？")]);
    messages.submit("two", Request::WaitFor { task: "one".into() })?;
    messages.submit("one", Request::Extend { files: vec!["new.txt".into()] })?;
    messages.submit("one", Request::Revision { task: "two".into(), feedback: "额外条件".into() })?;
    let draft = messages.propose(dir.path(), &initial)?;
    assert_eq!(initial, graph());
    assert_eq!(draft.tasks[1].deps, ["one"]);
    assert!(draft.tasks[1].acceptance.ends_with("额外条件"));
    assert!(messages.submit("two", Request::Extend { files: vec!["../secret".into()] }).is_err());
    Ok(())
}

#[test]
fn accepts_up_to_eight_checks() -> rt_infra::Result<()> {
    let dir = tempfile::tempdir()?;
    let mut draft = graph();
    let check = serde_json::from_value(json!({"name":"test","expect":"keep","script":"true"}))?;
    draft.tasks[0].checks = vec![check; 8];
    validate(dir.path(), &mut draft, true)?;
    let extra = draft.tasks[0].checks[0].clone();
    draft.tasks[0].checks.push(extra);
    assert_eq!(validate(dir.path(), &mut draft, true).unwrap_err().to_string(), "验收项过多");
    Ok(())
}
