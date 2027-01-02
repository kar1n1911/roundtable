use crate::{
    checkpoint::*,
    runner::{Repair, run_attempt},
    scheduler::{Choice, Quotas, choose},
};
use rt_infra::{Result, bail, git::GitRepo, storage::Checkpoints};
use rt_protocol::*;
use rt_providers::config::Configs;
use serde_json::json;
use std::{cell::RefCell, fs, path::Path};
use tokio_util::sync::CancellationToken;

async fn commit(git: &GitRepo, text: &str) -> Result<String> {
    git.command(&["add", "-A"]).await?;
    let user = ["-c", "user.name=Test", "-c", "user.email=t@localhost", "commit", "-m", text];
    git.command(&user).await?;
    git.snapshot_head().await
}
fn repair(data: &Path, commit: &str) -> Result<Repair> {
    let stamp = Stamp { version: 3, spec_hash: "hash".into(), commit: commit.into(), ..Default::default() };
    Ok(Repair { store: Some(TaskStore::new(data, "main", "one", stamp)?), ..Default::default() })
}

#[tokio::test]
async fn frozen_draft_survives_a_stop_but_not_a_changed_input() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (root, data) = (dir.path().join("repo"), dir.path().join("data"));
    fs::create_dir(&root)?;
    fs::create_dir(&data)?;
    let git = GitRepo::new(&root);
    git.command(&["init", "-b", "main"]).await?;
    for name in ["input", "old", "tool"] {
        fs::write(root.join(name), "base")?;
    }
    let base = commit(&git, "base").await?;
    let task: PlanTaskSpec = serde_json::from_value(json!({
        "id":"one","title":"one","acceptance":"ok","files":["old","tool"],"inputs":["input"]
    }))?;
    let calls = RefCell::new(vec![]);
    let run = async |repair: &mut Repair, stop: bool| {
        let cancel = CancellationToken::new();
        run_attempt(&root, &task, "node", &cancel, None, repair, |path, review, _| {
            calls.borrow_mut().push(if review { "review" } else { "work" });
            let (path, cancel) = (path.to_owned(), cancel.clone());
            async move {
                if review && stop {
                    cancel.cancel();
                    bail!("已取消");
                }
                if !review {
                    fs::remove_file(path.join("old"))?;
                    fs::write(path.join("tool"), "new")?;
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        fs::set_permissions(path.join("tool"), fs::Permissions::from_mode(0o755))?;
                    }
                }
                Ok("[OK]".to_string())
            }
        })
        .await
    };
    assert!(run(&mut repair(&data, &base)?, true).await.is_err());
    assert!(repair(&data, &base)?.store.unwrap().load()?.unwrap().is_frozen());

    // Another plan must not pick it up.
    let mut other = repair(&data, &base)?.store.unwrap();
    other.stamp.spec_hash = "other".into();
    assert!(other.load()?.is_none());

    // An unrelated commit is fine, a changed input is not.
    fs::write(root.join("unrelated"), "x")?;
    commit(&git, "unrelated").await?;
    calls.borrow_mut().clear();
    let copy = dir.path().join("copy");
    git.command(&["worktree", "add", "-b", "copy", copy.to_str().unwrap()]).await?;
    fs::write(root.join("input"), "changed")?;
    commit(&git, "input").await?;
    let mut changed = repair(&data, &base)?;
    assert!(run(&mut changed, true).await.is_err());
    assert_eq!(*calls.borrow(), ["work", "review"]);
    assert!(changed.remarks[0].contains("相关文件已变化"), "{:?}", changed.remarks);

    // The stamp of this second draft names the old commit, so move it on to reuse the files.
    let path = data.join("checkpoints/plan/main/3/one/state.json");
    let head = git.snapshot_head().await?;
    fs::write(&path, fs::read_to_string(&path)?.replace(&base, &head))?;
    calls.borrow_mut().clear();
    let done = run(&mut repair(&data, &head)?, false).await?;
    assert_eq!(*calls.borrow(), ["review"]);
    assert_eq!(git.snapshot_head().await?, done);
    assert!(!root.join("old").exists());
    let listed = git.command(&["ls-tree", "HEAD", "tool"]).await?;
    #[cfg(unix)]
    assert!(listed.starts_with("100755"), "{listed}");
    assert!(!listed.is_empty());
    Ok(())
}

#[tokio::test]
async fn rejected_draft_is_not_kept() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let root = dir.path().join("repo");
    fs::create_dir(&root)?;
    let git = GitRepo::new(&root);
    git.command(&["init", "-b", "main"]).await?;
    fs::write(root.join("a"), "base")?;
    let base = commit(&git, "base").await?;
    let task: PlanTaskSpec =
        serde_json::from_value(json!({"id":"one","title":"one","acceptance":"ok","files":["a"]}))?;
    let mut repair = repair(dir.path(), &base)?;
    let result = run_attempt(&root, &task, "node", &Default::default(), None, &mut repair, |path, review, _| {
        let path = path.to_owned();
        async move {
            if review {
                return Ok("[DISPUTE] 不对".to_string());
            }
            fs::write(path.join("a"), "new")?;
            Ok("done".into())
        }
    })
    .await;
    assert!(result.is_err());
    assert!(repair.store.unwrap().load()?.is_none());
    assert!(Checkpoints::open(dir.path()).is_ok());
    Ok(())
}

#[test]
fn resting_members_are_told_from_missing_ones() {
    let member = |who: &str, until: Option<i64>| -> MemberRecord {
        let runtime = who.split('-').next().unwrap();
        let mut member: MemberRecord = serde_json::from_value(json!({
            "room":"main","who":who,"runtime":runtime,"provider":runtime,"role":"engineer","model":""
        }))
        .unwrap();
        if until.is_some() {
            member.health = MemberHealth::Cooldown;
            member.sleep_until = until;
        }
        member
    };
    let pick = |members: &[MemberRecord], kind, author: Option<&MemberRecord>| {
        match choose(members, &Quotas::new(), kind, author, true, &Configs::new()) {
            Choice::Ready(m) => format!("ready {}", m.who),
            Choice::Resting(m) => format!("resting {}", m.who),
            Choice::Missing => "missing".into(),
        }
    };
    let (work, review) = (TaskKind::Implement, TaskKind::Review);
    let claude = member("claude", None);
    let codex = member("codex", Some(9));
    assert_eq!(pick(&[claude.clone(), codex.clone()], work, None), "ready claude");
    assert_eq!(pick(&[member("claude", Some(20)), codex.clone()], work, None), "resting codex");
    assert_eq!(pick(std::slice::from_ref(&claude), review, Some(&claude)), "missing");
    // A second seat of the same company does not replace the one that rests.
    let second = member("claude-2", None);
    let team = [claude.clone(), second.clone(), codex];
    assert_eq!(pick(&team, review, Some(&claude)), "resting codex");
    assert_eq!(pick(&team[..2], review, Some(&claude)), "ready claude-2");
    let mut paused = team[2].clone();
    paused.paused = true;
    assert_eq!(pick(&[claude.clone(), paused], review, Some(&claude)), "missing");
}
