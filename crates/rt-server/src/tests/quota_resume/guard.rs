//! Members and hooks that change what only the engine may write.
use super::*;
use std::sync::atomic::{AtomicU32, Ordering::SeqCst};

/// The delivery worktree, as a member without a sandbox could find it.
fn delivery(data: &Path) -> PathBuf {
    let entries = fs::read_dir(data.join("worktrees")).unwrap().map(|entry| entry.unwrap().path());
    let named = |path: &PathBuf| path.file_name().unwrap().to_str().unwrap().starts_with("roundtable-");
    entries.into_iter().find(named).unwrap()
}
/// Writes into the delivery worktree during the first calls of one stage.
async fn stray(f: &Fixture, stage: &'static str, times: u32) -> Result<Plan> {
    let (data, count) = (f.dir.path().to_owned(), AtomicU32::new(0));
    f.script.on(move |_, current, _| {
        if current == stage && count.fetch_add(1, SeqCst) < times {
            fs::write(delivery(&data).join("stray"), stage).unwrap();
        }
        None
    });
    f.generate(false).await?;
    f.script.log.lock().clear();
    f.approve(false).await
}

#[tokio::test]
async fn stray_writes_cost_no_repair_and_lose_no_work() -> Result<()> {
    for (stage, calls, text) in [
        ("work", vec!["codex work", "codex work", "claude review"], "codexcodex"),
        ("review", vec!["codex work", "claude review", "claude review"], "codex"),
    ] {
        let f = Fixture::pair().await?;
        let done = stray(&f, stage, 1).await?;
        assert_eq!(done.status, "done", "{}", done.error);
        assert_eq!(f.script.calls(), calls);
        // The second worker went on from the file the first one wrote.
        assert_eq!(f.file(&done, "a.rs").await?, text);
        assert!(f.file(&done, "stray").await.is_err());
        assert_eq!(fs::read_to_string(f.aside(&done, 1).join("stray"))?, stage);
        let row = &done.tasks[0];
        assert_eq!((done.automation.repairs_used, &row["attempt"]), (0, &json!(1)));
        let first = &row["attempts"][0];
        assert_eq!((&first["state"], &first["kind"]), (&json!("interrupted"), &json!("environment")));
        assert!(first["calls"].as_u64().unwrap() > 0);
        if stage == "work" {
            assert!(f.script.prompt("codex work").contains("上次执行中断"));
        }
    }
    Ok(())
}

#[tokio::test]
async fn the_fourth_stray_write_stops_the_plan() -> Result<()> {
    let f = Fixture::pair().await?;
    let blocked = stray(&f, "review", u32::MAX).await?;
    assert_eq!((blocked.status.as_str(), blocked.error.as_str()), ("blocked", "交付工作树多次被改动，已停止"));
    assert_eq!(f.script.calls().iter().filter(|call| *call == "claude review").count(), 4);
    assert_eq!(f.script.calls().iter().filter(|call| *call == "codex work").count(), 1);
    assert_eq!(blocked.tasks[0]["state"], "interrupted");
    assert_eq!(blocked.automation.repairs_used, 0);
    // The user can go on once the cause is gone.
    *f.script.hook.lock() = None;
    let done = f.approve(false).await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert!((1..=4).all(|number| f.aside(&done, number).join("stray").exists()));
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn hooks_cannot_change_what_is_delivered() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    for script in ["echo more >> a.rs; git add a.rs", "echo more > extra; git add extra", "echo more > extra"] {
        let f = Fixture::pair().await?;
        let hook = Path::new(&f.repo).join(".git/hooks/pre-commit");
        fs::create_dir_all(hook.parent().unwrap())?;
        fs::write(&hook, format!("#!/bin/sh\n{script}\n"))?;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o700))?;
        let blocked = f.start().await?;
        assert_eq!((blocked.status.as_str(), blocked.error.as_str()), ("blocked", "提交内容与固定稿不符"));
        let branch = blocked.branch.as_ref().unwrap();
        let reference = format!("refs/heads/{}", branch.name);
        let git = GitRepo::new(&f.repo);
        assert_eq!(git.command(&["rev-parse", &reference]).await?, blocked.base);
        assert_eq!(branch.commit, blocked.base);
        fs::remove_file(&hook)?;
        f.plan_command(json!({"action":"decide_blocked_task","task_id":"one","choice":"retry"})).await?;
        let done = f.settled().await?;
        assert_eq!(done.status, "done", "{script}: {}", done.error);
        assert!(f.file(&done, "extra").await.is_err());
    }
    Ok(())
}

#[tokio::test]
async fn a_crash_after_a_failed_draft_keeps_its_record() -> Result<()> {
    let mut f = Fixture::pair().await?;
    f.script.verdicts.lock().push_back("[DISPUTE] 缺少说明");
    f.script.pass("codex", "work");
    f.script.limit("codex", "work", SOON);
    f.generate(false).await?;
    // What is saved when the second draft begins is all that a crash would leave.
    let (data, room) = (f.dir.path().to_owned(), f.room.clone());
    let saved = Arc::new(parking_lot::Mutex::new(vec![]));
    let seen = saved.clone();
    f.script.on(move |_, stage, _| {
        if stage == "work" {
            let state = rt_infra::StateRepo::open(&data).unwrap();
            seen.lock().push(state.load_plan_state::<Value>(&room).unwrap().unwrap());
        }
        None
    });
    f.approve(false).await?;
    f.app.drop_plan_waits(&f.room)?;
    let crashed = saved.lock().pop().unwrap();
    let row = &crashed["tasks"][0];
    assert_eq!((&row["state"], &row["attempt"]), (&json!("working"), &json!(2)));
    assert!(row["error"].as_str().unwrap().contains("缺少说明"));
    assert_eq!(row["attempts"][0]["state"], "failed");
    f.app.state.save_plan_state(&f.room, &crashed)?;
    f.restart(&["codex", "claude"])?;
    assert_eq!(f.app.snapshot(&f.room, 0)?.metadata["plan"]["status"], "stopped");
    f.script.log.lock().clear();
    sleep(Duration::from_millis(60)).await;
    // Older clients only know how to retry.
    let retry = json!({"action":"decide_blocked_task","task_id":"*","choice":"retry","note":"写清楚"});
    f.plan_command(retry).await?;
    let done = f.settled().await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!((done.automation.repairs_used, &done.tasks[0]["attempt"]), (1, &json!(2)));
    let prompt = f.script.prompt("codex work");
    assert!(prompt.contains("缺少说明") && prompt.contains("写清楚"), "{prompt}");
    Ok(())
}
