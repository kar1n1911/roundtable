use super::*;
use rt_control::{Call, MockExecutor, PeerExecutor, Response};
use std::path::PathBuf;

struct PendingCalls;
impl PeerExecutor for PendingCalls {
    fn invoke(&self, _: Call, _: CancellationToken) -> Response<'_> {
        Box::pin(std::future::pending())
    }
}

async fn converge(app: &AppService, args: Value) -> Result<Value> {
    let reply = mcp_stdio::handle(
        app,
        json!({"id":1,"method":"tools/call","params":{"name":"converge","arguments":args}}),
    )
    .await;
    assert_eq!(reply["result"]["isError"], false, "{reply}");
    Ok(serde_json::from_str(
        reply["result"]["content"][0]["text"].as_str().unwrap(),
    )?)
}

#[tokio::test]
async fn independent_rooms_share_mcp_and_rpc_state() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::with_executor(
        dir.path(),
        ProviderRegistry::default(),
        Arc::new(PendingCalls),
    )?;
    let mut events = app.subscribe();
    let idle = app.rpc("control.snapshot", json!({})).await?;
    assert_eq!(idle["charter"]["status"]["phase"], "Idle");
    assert_eq!(idle["nodes"][0]["spec"]["model"], "claude-opus-5-6");
    assert_eq!(idle["nodes"][1]["spec"]["model"], "gpt-6.3-astra");
    assert!(
        app.rpc("control.start", json!({"room":"../outside","goal":"x"}))
            .await
            .is_err()
    );
    let a = converge(
        &app,
        json!({"action":"start","goal":"A","nodes":["claude-architect","claude-skeptic"]}),
    )
    .await?;
    let ServerEvent::RoomUpdated { room } = events.recv().await?;
    assert_eq!(room, "main");
    assert_eq!(a["nodes"][1]["meta"]["name"], "claude-skeptic");
    assert!(
        app.rpc("control.start", json!({"goal":"duplicate"}))
            .await
            .is_err()
    );
    let b = app
        .rpc("control.start", json!({"room":"other","goal":"B"}))
        .await?;
    assert_ne!(a["runId"], b["runId"]);
    assert_eq!(
        converge(&app, json!({"action":"runs"})).await?["runs"][0]["runId"],
        a["runId"]
    );
    assert_eq!(
        converge(&app, json!({"action":"status","run_id":a["runId"]})).await?["running"],
        true
    );
    assert!(
        app.rpc(
            "control.snapshot",
            json!({"room":"other","runId":a["runId"]})
        )
        .await
        .is_err()
    );
    let cancelled = app.rpc("control.cancel", json!({})).await?;
    assert_eq!(cancelled["running"], false);
    assert_eq!(
        app.rpc("control.snapshot", json!({"room":"other"})).await?["running"],
        true
    );
    assert_eq!(
        converge(&app, json!({"action":"cancel","room":"other"})).await?["running"],
        false
    );
    assert!(events.len() >= 3);
    Ok(())
}

struct CheckProject(PathBuf);
impl PeerExecutor for CheckProject {
    fn invoke(&self, call: Call, token: CancellationToken) -> Response<'_> {
        assert_eq!(call.cwd, self.0);
        assert_eq!(call.permission, WorkspacePermission::Workspace);
        MockExecutor.invoke(call, token)
    }
}

#[tokio::test]
async fn project_members_and_legacy_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let project = dir.path().canonicalize()?;
    let source = setup(dir.path(), "main").await?;
    let mut members = source.state.load_members("main")?;
    assert!(members.len() >= 2);
    members.truncate(2);
    members[0].who = "specialist".into();
    members[0].model.clear();
    members[1].model = "configured".into();
    let app = AppService::with_executor(
        dir.path(),
        source.providers.clone(),
        Arc::new(CheckProject(project.clone())),
    )?;
    let room = app.state.register_project(project.to_str().unwrap())?;
    for m in &mut members {
        m.room = room.clone();
    }
    app.state
        .set_room_permission(&room, WorkspacePermission::Workspace)?;
    app.state.save_members(&room, &members)?;
    let idle = app.rpc("control.snapshot", json!({"room":room})).await?;
    assert_eq!(idle["nodes"][0]["meta"]["name"], "specialist");
    assert_eq!(idle["nodes"][1]["spec"]["model"], "configured");
    let start = app
        .rpc("control.start", json!({"room":room,"goal":"inspect"}))
        .await?;
    assert_eq!(start["nodes"], idle["nodes"]);
    let id = start["runId"].as_str().unwrap();
    let plane = app.controls.lock()[&room].clone();
    let run = timeout(Duration::from_secs(5), plane.wait(id)).await??;
    assert_eq!(run.charter.status.phase, "Completed");
    let root = dir.path().join("control-runs");
    let file = format!("{id}.json");
    std::fs::copy(root.join(&room).join(&file), root.join(file))?;
    assert_eq!(
        app.rpc("control.runs", json!({})).await?["runs"][0]["runId"],
        id
    );
    assert_eq!(
        app.rpc("control.snapshot", json!({"runId":id})).await?["delivery"]["status"]["phase"],
        "Completed"
    );
    assert_eq!(
        app.rpc("control.snapshot", json!({"runId":""})).await?["runId"],
        id
    );
    assert_eq!(
        app.rpc("control.runs", json!({"room":"other"})).await?["runs"],
        json!([])
    );
    members[0].paused = true;
    app.state.save_members(&room, &members)?;
    for m in &mut members {
        m.room = "other".into();
    }
    app.state.save_members("other", &members)?;
    assert_eq!(
        app.rpc("control.snapshot", json!({"room":"other"})).await?["nodes"][0]["meta"]["name"],
        "claude"
    );
    Ok(())
}

/// Every model of the first run is gone, so the connected one steps in, in two roles.
#[cfg(unix)]
#[tokio::test]
async fn revision_falls_back_to_connected_models() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let configure = |id: &str| {
        let mut all = json!({});
        for builtin in rt_providers::config::IDS {
            all[builtin] = json!({"enabled":false});
        }
        all[id] = json!({"custom":true,"label":id,"kind":"cli","company":"Acme","binaryPath":"/bin/echo","defaultModel":"m"});
        std::fs::write(dir.path().join("providers.local.json"), all.to_string())
    };
    configure("old")?;
    let app = AppService::with_executor(
        dir.path(),
        ProviderRegistry::default(),
        Arc::new(MockExecutor),
    )?;
    let run = app
        .rpc("control.start", json!({"goal":"x","nodes":["old"]}))
        .await?;
    let plane = app.controls.lock()["main"].clone();
    plane.wait(run["runId"].as_str().unwrap()).await?;
    let change = json!({"runId":run["runId"],"targetKind":"rfc","targetId":"shared","instruction":"y"});

    let kept = app.rpc("control.revise_stage", change.clone()).await?;
    assert_eq!(kept["nodes"][0]["meta"]["name"], "old");
    plane.wait(kept["runId"].as_str().unwrap()).await?;

    configure("new")?;
    let moved = app.rpc("control.revise_stage", change).await?;
    assert_eq!(moved["nodes"][0]["meta"]["name"], "new-architect");
    assert_eq!(moved["nodes"][1]["meta"]["name"], "new-skeptic");
    plane.wait(moved["runId"].as_str().unwrap()).await?;
    Ok(())
}
