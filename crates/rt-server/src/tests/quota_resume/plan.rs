use super::*;

#[tokio::test]
async fn review_goes_on_after_a_restart_without_the_author() -> Result<()> {
    let mut f = Fixture::pair().await?;
    f.script.limit("claude", "review", SOON);
    let paused = f.start().await?;
    assert_eq!(paused.status, "stopped", "{}", paused.error);
    assert_eq!(paused.tasks[0]["state"], "interrupted");
    assert_eq!(paused.tasks[0]["attempt"], 0);
    let wait = f.wait();
    assert_eq!((wait.kind, wait.stage.as_str(), wait.who.as_str()), (WaitKind::Plan, "reviewing", "claude"));
    assert_eq!(wait.kept, ["task_frozen"]);
    assert_eq!(wait.quota_key, "claude/*");
    let shown = f.automation();
    assert_eq!((&shown["state"], &shown["needsUser"]), (&json!("waiting_quota"), &json!(false)));
    assert!(!json!(f.app.snapshot(&f.room, 0)?).to_string().contains("private diagnostic"));
    assert_eq!(fs::read_to_string(f.checkpoint("one/files/a.rs"))?, "codex");

    // The system cleans its temporary files while the work waits.
    fs::remove_dir_all(f.tree(&paused))?;
    f.restart(&["codex", "claude"])?;
    f.app.clean_quota_records()?;
    assert_eq!(f.app.wake_due(now()).await?, 0);
    f.script.log.lock().clear();
    let done = f.wake().await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(f.script.calls(), ["claude review"]);
    assert!(f.script.prompt("claude review").contains("交付"));
    assert_eq!(f.file(&done, "a.rs").await?, "codex");
    assert_eq!(done.automation.repairs_used, 0);
    assert!(f.no_wait());
    assert!(!f.checkpoint("plan.json").exists());
    assert_eq!(GitRepo::new(&f.repo).snapshot_head().await?, done.base);
    Ok(())
}

#[tokio::test]
async fn changed_frozen_draft_is_written_again() -> Result<()> {
    let f = Fixture::pair().await?;
    f.script.limit("claude", "review", SOON);
    f.start().await?;
    fs::write(f.checkpoint("one/files/a.rs"), "changed")?;
    f.script.log.lock().clear();
    let done = f.wake().await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(f.script.calls(), ["codex work", "claude review"]);
    assert_eq!(f.file(&done, "a.rs").await?, "codex");
    assert!(done.automation.log.iter().any(|line| line.contains("内容与摘要不符")));
    Ok(())
}

#[tokio::test]
async fn partial_work_is_kept_only_inside_the_allowed_files() -> Result<()> {
    for (extra, kept, result) in [(None, true, "half codex"), (Some(("other.rs", "x")), false, "codex")] {
        let f = Fixture::pair().await?;
        *f.script.partial.lock() = [("a.rs", "half ")].into_iter().chain(extra).collect();
        f.script.limit("codex", "work", SOON);
        let paused = f.start().await?;
        let wait = f.wait();
        assert_eq!((wait.stage.as_str(), wait.kept.is_empty()), ("implementing", !kept));
        assert_eq!(f.checkpoint("one").exists(), kept);
        assert_eq!(paused.automation.log.iter().any(|line| line.contains("越界修改")), !kept);
        let done = f.wake().await?;
        assert_eq!(done.status, "done", "{}", done.error);
        assert_eq!(f.file(&done, "a.rs").await?, result);
        assert_eq!(f.script.prompt("codex work").contains("上次执行中断"), kept);
        assert_eq!(done.automation.repairs_used, 0);
    }
    Ok(())
}

#[tokio::test]
async fn quota_costs_no_repair_and_keeps_the_real_error() -> Result<()> {
    let f = Fixture::pair().await?;
    f.script.verdicts.lock().push_back("[DISPUTE] 缺少说明");
    // The first draft works. The repair runs out of quota.
    f.script.pass("codex", "work");
    f.script.limit("codex", "work", SOON);
    let paused = f.start().await?;
    let row = &paused.tasks[0];
    assert_eq!((&row["state"], &row["attempt"]), (&json!("interrupted"), &json!(1)), "{row}");
    assert!(row["error"].as_str().unwrap().contains("缺少说明"), "{row}");
    assert_eq!(paused.automation.repairs_used, 1);
    assert_eq!(f.wait().kept, ["task_partial"]);
    let done = f.wake().await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!((done.automation.repairs_used, &done.tasks[0]["attempt"]), (1, &json!(2)));
    assert!(f.script.prompt("codex work").contains("上次未通过原因：复核未通过 [DISPUTE] 缺少说明"));
    Ok(())
}

#[tokio::test]
async fn independent_tasks_finish_before_the_plan_waits() -> Result<()> {
    let mut tasks = json!([task("one", "a.rs"), task("two", "b.rs"), task("three", "c.rs")]);
    tasks[1]["deps"] = json!(["one"]);
    tasks[0]["owner"] = json!("codex");
    let f = Fixture::new(&["codex", "claude", "agy"], tasks).await?;
    f.script.limit("codex", "work", HOUR);
    let paused = f.start().await?;
    let states: Vec<_> = paused.tasks.iter().map(|row| row["state"].clone()).collect();
    assert_eq!(states, ["interrupted", "waiting_dependency", "integrated"], "{}", paused.error);
    // The third task had no owner, so somebody else took it.
    assert_ne!(paused.tasks[2]["worker"], "codex");
    let wait = f.wait();
    assert_eq!((wait.task_id.as_deref(), wait.waits), (Some("one"), 1));
    assert!(f.app.wake_due(now()).await? == 0 && wait.resume_at_ms.unwrap() > now() + 60 * MINUTE);
    // A click may try the account early.
    f.quota("quota.resume").await?;
    let done = f.settled().await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(done.tasks[0]["worker"], "codex");
    assert_eq!(done.tasks[2], paused.tasks[2]);
    Ok(())
}

#[tokio::test]
async fn files_left_by_a_crash_are_undone_or_kept_aside() -> Result<()> {
    for (text, kept) in [("codex", false), ("unknown", true)] {
        let f = Fixture::pair().await?;
        f.script.limit("claude", "review", SOON);
        let paused = f.start().await?;
        fs::write(f.tree(&paused).join("a.rs"), text)?;
        let done = f.wake().await?;
        assert_eq!(done.status, "done", "{}", done.error);
        assert_eq!(f.file(&done, "a.rs").await?, "codex");
        assert!(f.no_wait());
        let aside = f.aside(&paused, 1);
        assert_eq!(aside.exists(), kept);
        if kept {
            assert_eq!(fs::read_to_string(aside.join("a.rs"))?, text);
            let told = |line: &String| line.contains("已保留 1 个未确认文件") && line.ends_with("：a.rs");
            assert!(done.automation.log.iter().any(told), "{:?}", done.automation.log);
        }
    }
    Ok(())
}

#[tokio::test]
async fn waker_and_user_start_the_work_once() -> Result<()> {
    let f = Fixture::pair().await?;
    f.script.limit("claude", "review", SOON);
    f.start().await?;
    sleep(Duration::from_millis(60)).await;
    f.script.log.lock().clear();
    let other = open(f.dir.path(), &["codex", "claude"], &f.script)?;
    let id = f.wait().id;
    let later = now() + 3 * MINUTE;
    let (a, b, c) = tokio::join!(
        f.app.resume_wait(&f.room, &id, false, later),
        other.resume_wait(&f.room, &id, true, later),
        f.app.resume_wait(&f.room, &id, true, later),
    );
    let started = [a, b, c].into_iter().filter(|result| matches!(result, Ok(true))).count();
    assert_eq!(started, 1);
    timeout(Duration::from_secs(20), async {
        while f.app.load_plan(&f.room).unwrap().status != "done" {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await?;
    assert_eq!(f.script.calls(), ["claude review"]);
    Ok(())
}
