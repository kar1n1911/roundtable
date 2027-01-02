use super::*;
use rt_control::crd::RunSnapshot;

async fn start(f: &Fixture, nodes: Value) -> Result<RunSnapshot> {
    let params = json!({"room":f.room,"goal":"比较方案","nodes":nodes});
    let run: RunSnapshot = serde_json::from_value(f.app.rpc("control.start", params).await?)?;
    ended(f, &run.run_id).await
}
async fn ended(f: &Fixture, id: &str) -> Result<RunSnapshot> {
    timeout(Duration::from_secs(10), f.app.control_plane(&f.room)?.wait(id)).await?
}

#[tokio::test]
async fn restarted_service_continues_the_same_run() -> Result<()> {
    let mut f = Fixture::pair().await?;
    f.app.state.set_room_permission(&f.room, WorkspacePermission::Workspace)?;
    f.script.limit("codex", "work", SOON);
    let run = start(&f, Value::Null).await?;
    let wait = f.wait();
    assert_eq!((wait.kind, &wait.target, wait.who.as_str()), (WaitKind::Converge, &run.run_id, "codex"));
    assert_eq!((wait.stage.as_str(), wait.quota_key.as_str()), ("work", "codex/*"));
    assert!(wait.kept.contains(&"critiques".to_string()));
    let shown = run.waiting.as_ref().unwrap();
    assert_eq!((&shown.wait_id, run.running), (&wait.id, false));
    assert_eq!(run.charter.status.phase, "ExecutingWork");
    assert!(f.kept("converge"));
    let list = f.app.rpc("control.runs", json!({"room":f.room})).await?;
    assert_eq!(list["runs"][0]["waiting"]["waitId"], wait.id);
    // Tools see the wait, but they cannot push it aside.
    let args = json!({"room":f.room,"action":"start","goal":"另一个"});
    assert!(f.app.tool("converge", &args).await.unwrap_err().to_string().contains("等待额度"));

    // The room became read-only while the run waited, and it stays so.
    f.restart(&["codex", "claude"])?;
    f.app.state.set_room_permission(&f.room, WorkspacePermission::Read)?;
    assert!(f.script.permissions.lock().drain(..).all(|p| p == WorkspacePermission::Workspace));
    f.wake_one().await?;
    let done = ended(&f, &run.run_id).await?;
    assert_eq!((&done.run_id, done.charter.status.phase.as_str()), (&run.run_id, "Completed"));
    assert!(f.script.permissions.lock().iter().all(|p| *p == WorkspacePermission::Read));
    for call in ["codex proposal", "claude proposal", "codex critique", "claude critique"] {
        assert_eq!(f.count(call), 1, "{call}");
    }
    assert_eq!(f.count("codex work") + f.count("claude work"), 3);
    let reasons: Vec<_> = done.events.iter().map(|e| e.reason.as_str()).collect();
    assert!(reasons.contains(&"QuotaWaiting") && reasons.contains(&"Resumed"));
    assert!(f.no_wait() && !f.kept("converge"));
    Ok(())
}

#[tokio::test]
async fn changed_seat_or_project_is_given_to_the_user() -> Result<()> {
    for (change, reason) in [("model", "更换模型"), ("removed", "已移除"), ("checkpoint", "断点缺失")] {
        let f = Fixture::pair().await?;
        f.script.limit("codex", "proposal", SOON);
        let run = start(&f, Value::Null).await?;
        let mut members = f.app.state.load_members(&f.room)?;
        match change {
            "model" => members.iter_mut().for_each(|m| m.model = "other".into()),
            "removed" => members.retain(|m| m.runtime != "codex"),
            _ => fs::remove_dir_all(f.dir.path().join("checkpoints/converge"))?,
        }
        f.app.state.save_members(&f.room, &members)?;
        sleep(Duration::from_millis(60)).await;
        assert_eq!(f.app.wake_due(now() + 3 * MINUTE).await?, 0);
        let wait = f.wait();
        assert_eq!(wait.state, WaitState::NeedsUser, "{change}");
        assert!(wait.reason.contains(reason), "{change}: {}", wait.reason);
        let shown = f.app.control_plane(&f.room)?.snapshot(Some(&run.run_id))?;
        assert!(shown.waiting.is_some());

        // The user gives up on it.
        let ended = f.app.rpc("control.cancel", json!({"room":f.room})).await?;
        assert_eq!(ended["charter"]["status"]["phase"], "Failed");
        assert!(ended["waiting"].is_null() && f.no_wait() && !f.kept("converge"));
        // A record that lost its run can still be cleared.
        f.app.state.save_wait(&wait)?;
        f.app.rpc("control.cancel", json!({"room":f.room})).await?;
        assert!(f.no_wait());
    }
    Ok(())
}

#[tokio::test]
async fn replacement_keeps_two_companies_and_its_own_name() -> Result<()> {
    let f = Fixture::new(&["codex", "claude", "agy"], json!([])).await?;
    f.script.limit("codex", "proposal", HOUR);
    let run = start(&f, json!(["claude", "codex"])).await?;
    for (member, reason) in [("codex", "已在本次收敛"), ("claude", "已在本次收敛"), ("claude-skeptic", "一家公司")] {
        let error = f.hand_to(member).await.unwrap_err().to_string();
        assert!(error.contains(reason) || member == "codex" && error.contains("额度"), "{member}: {error}");
        assert_eq!(f.wait().state, WaitState::Waiting);
    }
    f.hand_to("agy").await?;
    let done = ended(&f, &run.run_id).await?;
    assert_eq!(done.charter.status.phase, "Completed", "{:?}", done.events.last());
    assert_eq!(done.run_id, run.run_id);
    assert_eq!(done.proposals[1].spec.peer, "agy");
    assert_eq!(done.proposals[1].spec.company, "google");
    assert_eq!((f.count("claude proposal"), f.count("codex proposal"), f.count("agy proposal")), (1, 1, 1));
    let old = done.nodes.iter().find(|n| n.meta.name == "codex").unwrap();
    assert!(old.status.state == "Degraded" && old.status.last_error.as_ref().unwrap().contains("agy"));
    assert!(f.no_wait());
    Ok(())
}

#[tokio::test]
async fn three_idle_waits_are_counted_across_resumptions() -> Result<()> {
    let f = Fixture::pair().await?;
    for _ in 0..4 {
        f.script.limit("codex", "proposal", None);
    }
    let run = start(&f, Value::Null).await?;
    // The first wait follows the finished proposal of Claude, so it starts the count.
    for waits in 1..=3 {
        let wait = f.wait();
        assert_eq!((wait.waits, wait.state), (waits, WaitState::Waiting));
        f.app.state.wake_quota("codex/*", now())?;
        assert_eq!(f.app.wake_due(wait.resume_at_ms.unwrap()).await?, 1);
        ended(&f, &run.run_id).await?;
    }
    assert_eq!((f.wait().waits, f.wait().state), (4, WaitState::NeedsUser));
    f.quota("quota.resume").await?;
    assert_eq!(ended(&f, &run.run_id).await?.charter.status.phase, "Completed");
    assert_eq!(f.count("claude proposal"), 1);
    Ok(())
}
