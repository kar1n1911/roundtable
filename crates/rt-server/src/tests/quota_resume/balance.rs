use super::*;

#[tokio::test]
async fn backup_reviews_same_draft_only_after_format_exhaustion() -> Result<()> {
    timeout(Duration::from_secs(20), async {
        let f = Fixture::new(&["claude", "codex", "agy"], json!([task("one", "a.rs")])).await?;
        f.script
            .verdicts
            .lock()
            .extend(["bad", "bad", "bad", "[OK_WITH_NOTES] note"]);
        let done = f.start().await?;
        assert_eq!(done.status, "done", "{}", done.error);
        assert_eq!(done.automation.repairs_used, 0);
        assert_eq!(f.count("codex work"), 1);
        assert_eq!(f.count("claude review"), 3);
        assert_eq!(f.count("agy review"), 1);
        let row = &done.tasks[0];
        let work = row["attempts"][0]["work"].as_array().unwrap();
        assert_eq!(work.len(), 5);
        assert_eq!(row["reviewer"], "agy");
        assert_eq!(work[4]["verdict"], "OK_WITH_NOTES");
        assert!(work[..4].iter().all(|w| w.get("verdict").is_none()));
        let shares = f.app.snapshot(&f.room, 0)?.metadata["plan"]["workload"].clone();
        assert!(
            shares
                .as_array()
                .unwrap()
                .iter()
                .any(|w| w["who"] == "agy" && w["reviewed"] == 1)
        );
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn quota_resume_keeps_exactly_one_worker_record() -> Result<()> {
    timeout(Duration::from_secs(20), async {
        let mut f = Fixture::pair().await?;
        f.script.limit("claude", "review", SOON);
        let paused = f.start().await?;
        let attempt = &paused.tasks[0]["attempts"][0];
        assert_eq!(attempt["work"][0]["kind"], "implement");
        assert_eq!(attempt["work"][1]["kind"], "review");
        assert!(attempt["work"][1].get("verdict").is_none());
        f.restart(&["codex", "claude"])?;
        f.app.clean_quota_records()?;
        let done = f.wake().await?;
        let history = done.tasks[0]["attempts"].as_array().unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(&history[0], attempt);
        assert_eq!(history[1]["work"].as_array().unwrap().len(), 1);
        assert_eq!(history[1]["work"][0]["verdict"], "OK");
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn resize_is_optional_and_quota_does_not_discard_valid_draft() -> Result<()> {
    timeout(Duration::from_secs(20), async {
        // The long draft has too many small tasks, which is the only reason to resize it.
        for n in [1, 20] {
            let mut tasks: Vec<_> = (0..n).map(|i| task(&format!("t{i}"), &format!("a{i}.rs"))).collect();
            tasks[0]["files"] = json!(["a", "b", "c", "d", "e"]);
            let f = Fixture::new(&["codex", "claude"], json!(tasks)).await?;
            f.script.pass("claude", "draft");
            f.script.limit("claude", "draft", HOUR);
            let snap = f.generate(false).await?;
            let draft = f.app.load_plan(&f.room)?;
            assert_eq!(draft.status, "draft");
            assert_eq!(draft.spec.tasks.len(), n);
            assert_eq!(f.count("claude draft"), 2);
            assert!(f.no_wait());
            assert_eq!(snap["metadata"]["plan"]["workload"], json!(draft.planned));
        }
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn serial_forecast_agrees_with_uninterrupted_execution() -> Result<()> {
    timeout(Duration::from_secs(30), async {
        let tasks: Vec<_> = (0..6).map(|i| task(&format!("t{i}"), &format!("a{i}.rs"))).collect();
        let f = Fixture::new(&["codex", "claude", "agy"], json!(tasks)).await?;
        let plan = f.start().await?;
        assert_eq!(plan.status, "done", "{}", plan.error);
        assert_eq!(
            json!(plan.planned),
            f.app.snapshot(&f.room, 0)?.metadata["plan"]["workload"]
        );
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn resize_precedes_review_and_invalid_json_keeps_original() -> Result<()> {
    timeout(Duration::from_secs(30), async {
        for valid in [false, true] {
            let mut first = task("first", "a");
            first["files"] = json!(["a", "b", "c", "d", "e"]);
            let f = Fixture::new(&["codex", "claude"], json!([first])).await?;
            first["files"] = json!(["a", "b", "c", "d"]);
            let new = json!({"goal":"文件","tasks":[first,task("second","e")]});
            *f.script.resize.lock() = Some(if valid { new.to_string() } else { "invalid".into() });
            f.generate(true).await?;
            let plan = f.app.load_plan(&f.room)?;
            assert_eq!(plan.spec.tasks.len(), if valid { 2 } else { 1 });
            assert_eq!(f.script.calls(), ["claude draft", "claude draft", "codex audit"]);
            assert_eq!(f.script.prompt("codex audit").contains("second"), valid);
            assert_eq!(plan.automation.drafting.len(), 3);
            assert_eq!(plan.automation.drafting[2].kind, "draft_review");
            assert_eq!(plan.automation.drafting[2].verdict.as_deref(), Some("OK"));
        }
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn dispute_keeps_reviewer_without_trying_a_backup() -> Result<()> {
    timeout(Duration::from_secs(20), async {
        let f = Fixture::new(&["claude", "codex", "agy"], json!([task("one", "a.rs")])).await?;
        f.script.verdicts.lock().extend(["[DISPUTE] missing", "[OK]"]);
        let plan = f.start().await?;
        assert_eq!(plan.status, "done", "{}", plan.error);
        assert_eq!(f.count("claude review"), 2);
        assert_eq!(f.count("agy review"), 0);
        let row = &plan.tasks[0];
        assert_eq!(row["attempts"][0]["work"][1]["verdict"], "DISPUTE");
        assert_eq!(row["attempts"][1]["work"][1]["who"], row["reviewer"]);
        let (_, _, ctx) = crate::plan_recovery::revision(
            &json!({"status":"blocked","goal":"test","repo":f.repo,"tasks":plan.tasks}),
            &f.repo,
            "",
        )?;
        let progress = &ctx["taskProgress"][0];
        assert!(progress.get("worker").is_none() && progress.get("reviewer").is_none());
        assert!(progress["attempts"][0].get("work").is_none());
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn self_review_cannot_unlock_automatic_approval() -> Result<()> {
    timeout(Duration::from_secs(20), async {
        let f = Fixture::pair().await?;
        let run = f
            .app
            .rpc("control.start", json!({"room":f.room,"goal":"test","nodes":["codex"]}))
            .await?;
        let id = run["runId"].as_str().unwrap();
        let finished = f.app.control_plane(&f.room)?.wait(id).await?;
        assert_eq!(finished.charter.status.phase, "Completed");
        assert!(!f.app.clear_for_code(&f.room, Some(id))?);
        f.app.state.set_automation(&f.room, None, Some(true))?;
        f.generate(true).await?;
        let draft = f.settled().await?;
        assert_eq!(draft.automation.draft_review["verdict"], "OK");
        assert_eq!(draft.status, "draft");
        assert!(draft.branch.is_none());
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn backup_waits_for_quota_without_rewriting_the_frozen_copy() -> Result<()> {
    timeout(Duration::from_secs(30), async {
        let f = Fixture::new(&["claude", "codex", "agy"], json!([task("one", "a.rs")])).await?;
        f.script.verdicts.lock().extend(["bad", "bad", "bad"]);
        f.script.limit("agy", "review", SOON);
        let plan = f.start().await?;
        assert_eq!(plan.status, "stopped");
        assert_eq!(f.wait().who, "agy");
        assert_eq!(plan.tasks[0]["reviewer"], "agy");
        let done = f.wake().await?;
        assert_eq!(done.status, "done", "{}", done.error);
        assert_eq!(f.count("codex work"), 1);
        assert_eq!(f.count("agy review"), 2);
        assert_eq!(done.automation.repairs_used, 0);
        Ok(())
    })
    .await?
}

#[tokio::test]
async fn chosen_reviewer_is_awaited_while_its_account_rests() -> Result<()> {
    let f = Fixture::new(&["claude", "codex", "agy"], json!([task("one", "a.rs")])).await?;
    f.generate(false).await?;
    let plan = f.app.load_plan(&f.room)?;
    let limit = QuotaLimit {
        reset_at_ms: Some(now() + HOUR.unwrap()),
        ..Default::default()
    };
    let members = f.app.enabled_members(&f.room)?;
    let key = rt_plan::balance::account(members.iter().find(|m| m.who == "agy").unwrap());
    f.app
        .state
        .settle_quota(&key, None, rt_infra::storage::QuotaOutcome::Exhausted(limit), now())?;
    let cancel = Default::default();
    let calls = crate::automation::Calls::new(&f.app, &cancel)?;
    let staff = |reviewer: &str| {
        let row = json!({"id":"one","worker":"codex","replacement":{"reviewer":reviewer},"attempts":[]});
        let mut repair = rt_plan::runner::Repair::new(Default::default());
        f.app
            .staff(&plan.spec.tasks[0], (&row, true), &members, &mut repair, &calls, &plan)
    };
    let chosen = staff("agy")?;
    assert_eq!((chosen.worker.who.as_str(), chosen.reviewer.who.as_str()), ("codex", "agy"));
    assert!(chosen.backup.is_none());
    for invalid in ["codex", "gone"] {
        assert!(staff(invalid).is_err());
    }
    Ok(())
}

#[tokio::test]
async fn preflight_cooldown_does_not_assign_or_charge_work() -> Result<()> {
    timeout(Duration::from_secs(20), async {
        let mut t = task("one", "a.rs");
        t["owner"] = json!("codex");
        let f = Fixture::new(&["claude", "codex"], json!([t])).await?;
        f.generate(false).await?;
        let limit = QuotaLimit {
            reset_at_ms: Some(now() + HOUR.unwrap()),
            ..Default::default()
        };
        f.app.state.settle_quota(
            "codex/*",
            None,
            rt_infra::storage::QuotaOutcome::Exhausted(limit),
            now(),
        )?;
        let plan = f.approve(false).await?;
        let row = &plan.tasks[0];
        assert_eq!(row["state"], "pending");
        assert!(row.get("worker").is_none() && row.get("reviewer").is_none());
        assert_eq!(row["attempts"], json!([]));
        assert_eq!(f.count("codex work"), 0);
        f.quota("quota.resume").await?;
        assert_eq!(f.settled().await?.status, "done");
        Ok(())
    })
    .await?
}
