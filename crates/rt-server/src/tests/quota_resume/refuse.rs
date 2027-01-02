use super::*;

#[tokio::test]
async fn changed_conditions_are_given_to_the_user() -> Result<()> {
    for (change, reason) in [
        ("commit", "新提交"),
        ("branch", "切换了分支"),
        ("auto", "自动模式已关闭"),
        ("model", "更换模型"),
        ("paused", "停用"),
        ("delivery", "交付分支"),
        ("plan", "计划已变化"),
        ("checkpoint", "断点缺失"),
    ] {
        let f = Fixture::pair().await?;
        f.script.limit("claude", "review", SOON);
        let auto = change == "auto";
        f.generate(auto).await?;
        let plan = f.approve(auto).await?;
        assert_eq!(plan.status, "stopped", "{change} {}", plan.error);
        let git = GitRepo::new(&f.repo);
        let branch = plan.branch.clone().unwrap();
        match change {
            "commit" => f.commit("user.txt").await?,
            "branch" => drop(git.command(&["checkout", "-b", "other"]).await?),
            "auto" => f.app.state.set_automation(&f.room, Some(false), None)?,
            "delivery" => {
                f.commit("user.txt").await?;
                let head = git.snapshot_head().await?;
                git.command(&["update-ref", &format!("refs/heads/{}", branch.name), &head]).await?;
                git.command(&["reset", "--hard", &plan.base]).await?;
            }
            "plan" => {
                let mut plan = plan.clone();
                plan.spec.tasks[0].acceptance = "更宽松".into();
                f.app.state.save_plan_state(&f.room, &plan)?;
            }
            "checkpoint" => fs::remove_file(f.checkpoint("plan.json"))?,
            _ => {
                let mut members = f.app.state.load_members(&f.room)?;
                let seat = members.iter_mut().find(|m| m.runtime == "claude").unwrap();
                if change == "model" { seat.model = "other".into() } else { seat.paused = true }
                f.app.state.save_members(&f.room, &members)?;
            }
        }
        sleep(Duration::from_millis(60)).await;
        let calls = f.script.calls().len();
        assert_eq!(f.app.wake_due(now() + 3 * MINUTE).await?, 0, "{change}");
        let wait = f.wait();
        assert_eq!((wait.state, wait.resume_at_ms), (WaitState::NeedsUser, None), "{change}");
        assert!(wait.reason.contains(reason), "{change}: {}", wait.reason);
        let shown = f.automation();
        assert_eq!((&shown["state"], &shown["needsUser"]), (&json!("awaiting_user"), &json!(true)));
        assert!(f.checkpoint("one/state.json").exists());
        assert_eq!(f.script.calls().len(), calls);
        assert_eq!(f.app.load_plan(&f.room)?.status, "stopped");
        fs::remove_dir_all(tree(&plan))?;
    }
    Ok(())
}

#[tokio::test]
async fn missing_members_are_an_error_and_never_a_wait() -> Result<()> {
    let f = Fixture::new(&["claude"], json!([task("one", "a.rs")])).await?;
    let mut members = f.app.state.load_members(&f.room)?;
    members.truncate(1);
    f.app.state.save_members(&f.room, &members)?;
    f.generate(false).await?;
    assert!(f.approve(false).await.err().unwrap().to_string().contains("没有可用复核者"));
    assert!(f.no_wait());

    // The same during a run, when the only reviewer leaves while its account rests.
    let f = Fixture::pair().await?;
    f.script.limit("claude", "review", HOUR);
    let plan = f.start().await?;
    let mut members = f.app.state.load_members(&f.room)?;
    members.retain(|m| m.runtime != "claude");
    f.app.state.save_members(&f.room, &members)?;
    let blocked = f.approve(false).await?;
    assert_eq!(blocked.status, "blocked");
    assert!(blocked.error.contains("没有可用复核者"), "{}", blocked.error);
    assert!(f.no_wait());
    fs::remove_dir_all(tree(&plan))?;
    Ok(())
}

#[tokio::test]
async fn replacement_stays_independent() -> Result<()> {
    let f = Fixture::new(&["codex", "claude", "agy"], json!([task("one", "a.rs")])).await?;
    f.script.limit("claude", "review", HOUR);
    f.start().await?;
    assert_eq!(f.wait().who, "claude");
    let own = f.replace("codex").await.unwrap_err().to_string();
    assert!(own.contains("不能复核自己"), "{own}");
    assert_eq!(f.wait().state, WaitState::Waiting);
    f.script.log.lock().clear();
    f.replace("agy").await?;
    let done = f.settled().await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(f.script.calls(), ["agy review"]);
    // The account that ran out was left alone.
    assert_eq!(f.app.quota_status()?.accounts[0].key, "claude/*");

    // A new worker starts over, because the former one may review.
    let f = Fixture::pair().await?;
    *f.script.partial.lock() = vec![("a.rs", "half ")];
    f.script.limit("codex", "work", HOUR);
    f.start().await?;
    f.script.log.lock().clear();
    f.replace("claude").await?;
    let plan = f.settled().await?;
    assert_eq!(f.script.calls(), ["claude work"]);
    let wait = f.wait();
    assert_eq!((wait.stage.as_str(), wait.who.as_str()), ("reviewing", "codex"));
    assert_eq!(fs::read_to_string(f.checkpoint("one/files/a.rs"))?, "claude");
    fs::remove_dir_all(tree(&plan))?;
    Ok(())
}

#[tokio::test]
async fn three_waits_without_progress_end_the_automatic_attempts() -> Result<()> {
    let f = Fixture::pair().await?;
    for _ in 0..4 {
        f.script.limit("claude", "review", None);
    }
    let plan = f.start().await?;
    for waits in 1..=3 {
        let wait = f.wait();
        assert_eq!((wait.waits, wait.state), (waits, WaitState::Waiting));
        let pause = wait.resume_at_ms.unwrap() - now();
        let minutes = [15, 30, 60][waits as usize - 1];
        assert!((minutes - 1) * MINUTE < pause && pause <= minutes * MINUTE, "{pause}");
        f.app.state.wake_quota("claude/*", now())?;
        assert_eq!(f.app.wake_due(wait.resume_at_ms.unwrap()).await?, 1);
        f.settled().await?;
    }
    let wait = f.wait();
    assert_eq!((wait.waits, wait.state), (4, WaitState::NeedsUser));
    assert_eq!(f.script.calls().iter().filter(|call| *call == "codex work").count(), 1);
    // A click allows new attempts, and the review finally happens.
    f.quota("quota.resume").await?;
    assert_eq!(f.settled().await?.status, "done");
    assert!(!tree(&plan).exists());
    Ok(())
}

#[tokio::test]
async fn setting_and_stop_apply_at_once() -> Result<()> {
    let f = Fixture::pair().await?;
    f.script.limit("claude", "review", HOUR);
    let plan = f.start().await?;
    let auto = |enabled| f.app.rpc("quota.set_auto_resume", json!({"enabled":enabled}));
    assert_eq!(auto(false).await?["autoResumeQuota"], false);
    let wait = f.wait();
    assert_eq!((wait.state, wait.resume_at_ms), (WaitState::Waiting, None));
    assert_eq!(f.app.wake_due(now() + 120 * MINUTE).await?, 0);
    auto(true).await?;
    assert!(f.wait().resume_at_ms.is_some());

    f.quota("quota.stop").await?;
    let wait = f.wait();
    assert_eq!((wait.state, wait.resume_at_ms), (WaitState::NeedsUser, None));
    auto(true).await?;
    assert_eq!(f.wait().state, WaitState::NeedsUser);
    assert!(f.checkpoint("one/state.json").exists());

    for name in crate::mcp_stdio::NAMES {
        assert!(!name.contains("quota"));
    }
    for method in ["resume", "stop", "replace", "set_auto_resume"] {
        let args = json!({"room":f.room,"waitId":wait.id,"member":"codex","enabled":true});
        assert!(f.app.tool(&format!("quota.{method}"), &args).await.is_err());
    }
    // Stopping the plan ends the wait. The finished draft stays for a later approval.
    f.plan_command(json!({"action":"stop"})).await?;
    assert!(f.no_wait() && f.checkpoint("one/state.json").exists());

    let study: QuotaWait = serde_json::from_value(json!({
        "id":"s","room":f.room,"kind":"study","target":"r","quotaKey":"codex/*","resumeAtMs":1
    }))?;
    f.app.state.save_wait(&study)?;
    assert_eq!(f.app.wake_due(now()).await?, 0);
    // A wait without its study is explained instead of being tried again and again.
    assert!(f.wait().state == WaitState::NeedsUser && f.wait().reason.contains("轮次已变化"));
    fs::remove_dir_all(tree(&plan))?;
    Ok(())
}
