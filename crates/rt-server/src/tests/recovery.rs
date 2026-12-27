use super::*;

#[tokio::test]
async fn restart_cancel_unblocks_member_commands() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let study = json!({"round":"r1","phase":"answer","question":"保留原题"});
    rt_infra::StateRepo::open(dir.path())?.save_study_state("main", study)?;
    let app = AppService::open(dir.path())?;
    let mut events = app.subscribe();
    let cancel = |round: &str| {
        StudioCommand::Research(ResearchCommand::Cancel { room: "main".into(), round: round.into() })
    };
    assert!(app.command(cancel("older")).await.is_err());
    assert_eq!(app.snapshot("main", 0)?.active_study_phase, Some(StudyPhase::Answer));
    assert!(events.try_recv().is_err());
    let result = app.command(cancel("r1")).await?;
    assert_eq!(result.active_study_phase, None);
    assert_eq!(result.metadata["study"]["phase"], "cancelled");
    assert_eq!(result.metadata["study"]["question"], "保留原题");
    assert!(matches!(events.try_recv()?,ServerEvent::RoomUpdated{room} if room=="main"));
    let added = app
        .command(StudioCommand::Member(MemberCommand::Add {
            room: "main".into(),
            who: "甲".into(),
            provider: "local".into(),
            role: RoleId::Analyst,
            model: String::new(),
            effort: EffortMode::Auto,
            port: None,
        }))
        .await?;
    assert_eq!(added.peers.len(), 1);
    assert!(app.command(cancel("r1")).await.is_err());
    Ok(())
}

#[tokio::test]
async fn restart_stop_preserves_plan_metadata() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    for status in ["running", "planning", "draft", "done", "stopped"] {
        let plan = json!({"status":status,"version":7});
        app.state.save_plan_state("main", &plan)?;
        let mut events = app.subscribe();
        let stop = StudioCommand::Plan(PlanCommand::Stop { room: "main".into() });
        let result = app.command(stop).await;
        let stored = app.state.load_plan_state::<Value>("main")?.unwrap();
        if matches!(status, "running" | "planning") {
            result?;
            assert_eq!(stored, json!({"status":"stopped","version":7}));
            assert!(matches!(events.try_recv()?,ServerEvent::RoomUpdated{room} if room=="main"));
        } else {
            assert!(result.is_err());
            assert_eq!(stored, plan);
            assert!(events.try_recv().is_err());
        }
    }
    Ok(())
}
