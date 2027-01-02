use super::*;

#[tokio::test]
async fn controls_and_other_rooms_bypass_a_busy_room() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let room = "busy".to_string();
    let token = CancellationToken::new();
    app.plans.lock().insert(room.clone(), token.clone());
    let _guard = app.room_lock(&room).lock_owned().await;
    assert!(app.room_lock(&room).try_lock().is_err());
    timeout(Duration::from_secs(1), async {
        app.command(StudioCommand::Plan(PlanCommand::Stop { room: room.clone() })).await?;
        assert!(token.is_cancelled());
        app.command(StudioCommand::Workspace(WorkspaceCommand::SwitchRoom { room: room.clone() })).await?;
        assert_eq!(app.current(), room);
        app.rpc("workflows.list", json!({"room":room})).await?;
        app.command(StudioCommand::Discussion(DiscussionCommand::CreateTask {
            room: "other".into(),
            title: "test".into(),
        }))
        .await?;
        let (sender, mut receiver) = tokio::sync::mpsc::channel(2);
        app.studies.lock().insert(room.clone(), ("r".into(), sender, CancellationToken::new()));
        for action in [
            ResearchCommand::SkipSeat { room: room.clone(), round: "r".into(), member: "a".into() },
            ResearchCommand::RetrySeat { room: room.clone(), round: "r".into(), member: "a".into() },
        ] {
            app.command(StudioCommand::Research(action)).await?;
            assert!(receiver.try_recv().is_ok());
        }
        app.studies.lock().remove(&room);
        app.state.save_study_state(&room, json!({"round":"r","phase":"answer"}))?;
        app.command(StudioCommand::Research(ResearchCommand::Cancel { room, round: "r".into() })).await?;
        Ok::<_, anyhow::Error>(())
    })
    .await??;
    Ok(())
}

struct Discovery(&'static str, Arc<DraftGate>);
impl ProviderAdapter for Discovery {
    fn metadata(&self) -> ProviderMetadata {
        Simulated(self.0, None).metadata()
    }
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async {
            self.1.entered.notify_one();
            self.1.release.notified().await;
            Ok(true)
        })
    }
    fn list_models(&self, _: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn build_invocation(&self, _: &Request) -> Result<Invocation> {
        unreachable!()
    }
    fn invoke(&self, _: Request, _: CancellationToken) -> Pending<'_, String> {
        unreachable!()
    }
}

#[tokio::test]
async fn discovery_overlaps_and_commits_against_fresh_members() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut registry = ProviderRegistry::default();
    let gates = [Arc::new(DraftGate::default()), Arc::new(DraftGate::default())];
    for (id, gate) in ["claude", "codex"].into_iter().zip(&gates) {
        registry.register(Arc::new(Discovery(id, gate.clone())));
    }
    let app = AppService::with_registry(dir.path(), registry)?;
    let running = app.clone();
    let task = tokio::spawn(async move {
        running.command(StudioCommand::Member(MemberCommand::AutoFormTeam { room: "main".into() })).await
    });
    for gate in &gates {
        timeout(Duration::from_secs(2), gate.entered.notified()).await?;
    }
    let add = MemberCommand::Add {
        room: "main".into(),
        provider: "codex".into(),
        who: "existing".into(),
        role: RoleId::Analyst,
        model: String::new(),
        effort: EffortMode::Auto,
        port: None,
    };
    timeout(Duration::from_secs(1), app.command(StudioCommand::Member(add))).await??;
    for gate in gates.iter().rev() {
        gate.release.notify_one();
    }
    let result = task.await??;
    assert_eq!(result.peers.iter().map(|m| m.who.as_str()).collect::<Vec<_>>(), ["existing", "claude"]);
    Ok(())
}
