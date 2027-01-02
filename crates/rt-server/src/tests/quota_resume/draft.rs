use super::*;

#[tokio::test]
async fn author_goes_on_with_the_same_counters() -> Result<()> {
    let mut bad = task("one", "a.rs");
    bad["files"] = json!(["../outside"]);
    let mut f = Fixture::new(&["codex", "claude"], json!([bad])).await?;
    // The first answer is invalid, the correction runs out of quota.
    f.script.pass("claude", "draft");
    f.script.limit("claude", "draft", SOON);
    let shown = f.generate(false).await?;
    assert_eq!(shown["metadata"]["plan"]["status"], "stopped");
    let wait = f.wait();
    assert_eq!((wait.kind, wait.stage.as_str(), wait.target.as_str()), (WaitKind::Draft, "planning", "1"));
    assert_eq!(wait.kept, ["draft"]);
    let shown = f.automation();
    assert_eq!((&shown["state"], &shown["needsUser"]), (&json!("waiting_quota"), &json!(false)));
    // The prompt holds unpublished drafts, so only the checkpoint has it.
    assert!(!json!(f.app.snapshot(&f.room, 0)?).to_string().contains("只返回 JSON"));

    f.restart(&["codex", "claude"])?;
    f.script.log.lock().clear();
    sleep(Duration::from_millis(60)).await;
    assert_eq!(f.app.wake_due(now() + 3 * MINUTE).await?, 1);
    timeout(Duration::from_secs(10), async {
        while f.wait().state != WaitState::NeedsUser {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await?;
    // One correction was already spent, so only two answers were left.
    assert_eq!(f.script.calls(), ["claude draft", "claude draft"]);
    assert!(f.script.prompt("claude draft").contains("校验错误"));
    let plan = &f.app.snapshot(&f.room, 0)?.metadata["plan"];
    assert_eq!((&plan["status"], &plan["version"]), (&json!("failed"), &json!(1)));
    Ok(())
}

#[tokio::test]
async fn only_the_review_of_a_draft_is_repeated() -> Result<()> {
    for approve in [false, true] {
        let f = Fixture::pair().await?;
        f.script.limit("codex", "audit", SOON);
        f.generate(true).await?;
        let draft = f.app.load_plan(&f.room)?;
        assert_eq!((draft.status.as_str(), f.wait().stage.as_str()), ("draft", "draft_review"));
        assert_eq!(f.automation()["state"], "waiting_quota");
        f.script.log.lock().clear();
        if approve {
            // The user does not have to wait for the second opinion.
            sleep(Duration::from_millis(60)).await;
            assert_eq!(f.approve(true).await?.status, "done");
            assert!(f.no_wait());
            assert!(!f.dir.path().join(format!("checkpoints/draft/{}/1", f.room)).exists());
            continue;
        }
        f.app.state.set_automation(&f.room, None, Some(true))?;
        sleep(Duration::from_millis(60)).await;
        assert_eq!(f.app.wake_due(now() + 3 * MINUTE).await?, 1);
        timeout(Duration::from_secs(20), async {
            while f.app.load_plan(&f.room).map_or(true, |plan| plan.status != "done") {
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await?;
        let done = f.settled().await?;
        assert_eq!(f.script.calls(), ["codex audit", "codex work", "claude review"]);
        assert_eq!((done.version, &done.spec_hash), (1, &draft.spec_hash));
        assert_eq!(done.automation.approval["by"], "auto");
        assert!(f.no_wait());
    }
    Ok(())
}

#[tokio::test]
async fn waiting_revision_shows_the_old_draft_until_it_is_replaced() -> Result<()> {
    let f = Fixture::pair().await?;
    f.generate(false).await?;
    let old = f.app.load_plan(&f.room)?;
    f.script.limit("claude", "draft", HOUR);
    f.plan_command(json!({"action":"revise_draft","change":"改标题","auto":false})).await?;
    assert_eq!(f.app.load_plan(&f.room)?.version, old.version);
    assert_eq!(f.wait().target, "2");
    let result = f.app.tool("wait_result", &json!({"room":f.room,"round":"plan-2","seconds":0})).await?;
    assert_eq!(result["status"], "waiting_quota");

    // Codex can draft instead. The checkpoint still knows the revision.
    f.script.log.lock().clear();
    f.replace("codex").await?;
    let draft = f.settled().await?;
    assert_eq!((draft.version, draft.status.as_str()), (2, "draft"));
    assert_eq!(f.script.calls(), ["codex draft"]);
    assert!(f.script.prompt("codex draft").contains("改标题"));
    assert!(f.no_wait());

    // New commits make the waiting draft useless, which only the user can decide about.
    f.script.limit("codex", "draft", SOON);
    let mut members = f.app.state.load_members(&f.room)?;
    members.iter_mut().for_each(|m| m.paused = m.runtime == "claude");
    f.app.state.save_members(&f.room, &members)?;
    f.plan_command(json!({"action":"revise_draft","change":"再改","auto":false})).await?;
    f.commit("user.txt").await?;
    sleep(Duration::from_millis(60)).await;
    assert_eq!(f.app.wake_due(now() + 3 * MINUTE).await?, 0);
    assert!(f.wait().reason.contains("新提交"));
    f.plan_command(json!({"action":"stop"})).await?;
    assert!(f.no_wait());
    assert_eq!(f.app.load_plan(&f.room)?.version, 2);
    Ok(())
}

#[tokio::test]
async fn daemon_waker_runs_and_stops_with_its_owner() -> Result<()> {
    let f = Fixture::pair().await?;
    f.script.limit("claude", "review", SOON);
    f.start().await?;
    sleep(Duration::from_millis(60)).await;
    let id = f.wait().id;
    f.app.state.update_wait(&f.room, &id, |wait| wait.resume_at_ms = Some(now()))?;
    let waker = crate::quota::Waker::start(f.app.clone());
    timeout(Duration::from_secs(20), async {
        while f.app.load_plan(&f.room).unwrap().status != "done" {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await?;
    let owners = Arc::strong_count(&f.app.0);
    drop(waker);
    f.settled().await?;
    timeout(Duration::from_secs(5), async {
        while Arc::strong_count(&f.app.0) >= owners {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await?;
    Ok(())
}
