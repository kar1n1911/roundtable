use super::*;

#[tokio::test]
async fn stopped_or_orphaned_execution_continues_from_commits() -> Result<()> {
    let f = Fixture::new("stop").await?;
    let draft = f.start(false).await?;
    f.app
        .command(StudioCommand::Plan(PlanCommand::Approve {
            room: f.room.clone(),
            repo: f.repo.clone(),
            version: draft.version,
            spec_hash: draft.spec_hash.clone(),
            auto: true,
        }))
        .await?;
    timeout(Duration::from_secs(8), async {
        loop {
            let p = f.app.load_plan(&f.room).unwrap();
            if p.automation.calls_used >= 5 {
                break;
            }
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await?;
    f.app
        .command(StudioCommand::Plan(PlanCommand::Stop { room: f.room.clone() }))
        .await?;
    let mut interrupted = settled(&f.app, &f.room).await?;
    assert_eq!(interrupted.status, "stopped");
    assert_eq!(interrupted.tasks[0]["state"], "integrated");
    // Simulate process loss with a persisted running snapshot but no live lease.
    interrupted.status = "running".into();
    interrupted.automation.repairs_used = 5;
    f.app.state.save_plan_state(&f.room, &interrupted)?;
    let other = AppService::open(&f.app.data_dir)?;
    assert_eq!(other.snapshot(&f.room, 0)?.metadata["plan"]["status"], "stopped");
    let done = f.approve(&interrupted).await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(done.tasks[0], interrupted.tasks[0]);
    assert_eq!(done.automation.repairs_used, 5);
    assert_eq!(done.tasks.len(), 3);
    Ok(())
}

#[tokio::test]
async fn progressing_repairs_reach_fourth_attempt() -> Result<()> {
    let f = Fixture::new("four").await?;
    let done = f.start(true).await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(done.automation.repairs_used, 3);
    assert_eq!(done.tasks[0]["attempt"], 4);
    Ok(())
}

#[tokio::test]
async fn same_model_alias_cannot_self_approve() -> Result<()> {
    let f = Fixture::new("normal").await?;
    let mut seats = f.app.state.load_members(&f.room)?;
    for seat in &mut seats {
        seat.model = "shared".into();
    }
    f.app.state.save_members(&f.room, &seats)?;
    let plan = f.start(true).await?;
    assert_eq!(plan.status, "draft");
    assert!(plan.automation.draft_review.is_null());
    Ok(())
}

#[tokio::test]
async fn stale_revision_cannot_publish() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let a = rt_infra::StateRepo::open(dir.path())?;
    let b = rt_infra::StateRepo::open(dir.path())?;
    let old = a.plan_lease("a")?.revision;
    let new = b.plan_lease("a")?;
    b.save_owned_plan("a", new.revision, &42)?;
    assert!(a.save_owned_plan("a", old, &0).is_err());
    assert_eq!(a.load_plan_state::<u32>("a")?, Some(42));
    Ok(())
}

#[tokio::test]
async fn draft_review_correction_and_dispute_are_separately_bounded() -> Result<()> {
    let f = Fixture::new("format").await?;
    let draft = f.start(false).await?;
    assert_eq!(draft.automation.calls_used, 5);
    assert_eq!(draft.automation.draft_review["verdict"], "OK");
    assert_eq!(draft.automation.repairs_used, 0);
    let f = Fixture::new("dispute").await?;
    let draft = f.start(true).await?;
    assert_eq!(draft.status, "draft");
    assert_eq!(draft.automation.calls_used, 6);
    assert_eq!(draft.automation.draft_review["verdict"], "DISPUTE");
    Ok(())
}

#[tokio::test]
async fn missing_dependency_stops_before_worker() -> Result<()> {
    let f = Fixture::new("normal").await?;
    let git = GitRepo::new(&f.repo);
    fs::write(
        std::path::Path::new(&f.repo).join("sample.test.cjs"),
        "require('missing-roundtable-fixture')",
    )?;
    git.command(&["add", "sample.test.cjs"]).await?;
    git.command(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=t@localhost",
        "commit",
        "-m",
        "fixture",
    ])
    .await?;
    let plan = f.start(true).await?;
    assert_eq!(plan.status, "blocked");
    assert!(plan.error.contains("基线预检失败"));
    assert_eq!(plan.automation.calls_used, 2);
    assert_eq!(plan.automation.repairs_used, 0);
    assert!(plan.tasks.is_empty());
    Ok(())
}

#[tokio::test]
async fn plan_wide_budget_stops_even_when_tasks_make_progress() -> Result<()> {
    let f = Fixture::new("budget").await?;
    let plan = f.start(true).await?;
    assert_eq!(plan.status, "blocked", "{}", plan.error);
    assert_eq!(plan.automation.repairs_used, 8);
    assert_eq!(plan.tasks[0]["state"], "integrated");
    assert_eq!(plan.tasks[1]["state"], "integrated");
    assert_eq!(plan.tasks[2]["attempt"], 3);
    assert_eq!(plan.tasks[2]["state"], "blocked");
    f.app.state.set_automation(&f.room, Some(false), None)?;
    f.app.state.set_automation(&f.room, Some(true), None)?;
    let snapshot = f.app.snapshot(&f.room, 0)?;
    assert_eq!(snapshot.metadata["automation"]["repairsUsed"], 8);
    assert_eq!(snapshot.metadata["automation"]["needsUser"], true);
    Ok(())
}

#[tokio::test]
async fn contested_source_requires_manual_approval_even_after_clean_review() -> Result<()> {
    use rt_control::{ControlPlane, MockExecutor, RunRequest};
    let f = Fixture::new("normal").await?;
    let plane = Arc::new(
        ControlPlane::new(f.app.data_dir.clone(), Arc::new(MockExecutor))
            .for_room(&f.room, Arc::new(|_| {}))?,
    );
    let run = plane.start(RunRequest {
        goal: "idea".into(),
        ..Default::default()
    })?;
    let mut done = plane.wait(&run.run_id).await?;
    assert_eq!(done.charter.status.phase, "Completed");
    done.work_items[0]
        .status
        .attempts
        .last_mut()
        .unwrap()
        .review
        .as_mut()
        .unwrap()
        .verdict = "DISPUTE".into();
    let path = f
        .app
        .data_dir
        .join("control-runs")
        .join(&f.room)
        .join(format!("{}.json", run.run_id));
    fs::write(path, serde_json::to_vec(&done)?)?;
    let draft = f.start(true).await?;
    assert_eq!(
        draft.automation.source_run_id.as_deref(),
        Some(run.run_id.as_str())
    );
    assert_eq!(draft.automation.draft_review["verdict"], "OK");
    assert_eq!(draft.status, "draft");
    assert!(draft.branch.is_none());
    Ok(())
}
