use super::*;
use rt_control::{Call, MockExecutor, PeerExecutor, Response, Stage, crd::RunSnapshot};
use std::fs;

#[derive(Default)]
struct Trace(parking_lot::Mutex<Vec<(Stage, String, String)>>);
impl PeerExecutor for Trace {
    fn invoke(&self, c: Call, token: CancellationToken) -> Response<'_> {
        assert_eq!(c.permission, WorkspacePermission::Read);
        self.0
            .lock()
            .push((c.stage, c.object.clone(), c.prompt.clone()));
        MockExecutor.invoke(c, token)
    }
}
fn fixture() -> Result<(tempfile::TempDir, AppService, Arc<Trace>)> {
    let dir = tempfile::tempdir()?;
    let trace = Arc::new(Trace::default());
    let app = AppService::with_executor(dir.path(), ProviderRegistry::default(), trace.clone())?;
    Ok((dir, app, trace))
}
async fn finish(app: &AppService, room: &str, s: &Value) -> Result<Value> {
    let plane = app.controls.lock()[room].clone();
    let done = timeout(
        Duration::from_secs(5),
        plane.wait(s["runId"].as_str().unwrap()),
    )
    .await??;
    assert_eq!(
        done.charter.status.phase,
        "Completed",
        "{:?}",
        done.events.last()
    );
    Ok(json!(done))
}
async fn idea(app: &AppService) -> Result<Value> {
    let start = app.rpc("control.start", json!({"goal":"新想法"})).await?;
    assert_eq!(start["charter"]["spec"]["kind"], "idea");
    finish(app, "main", &start).await
}

#[tokio::test]
async fn project_states_and_analysis() -> Result<()> {
    let (dir, app, trace) = fixture()?;
    let brief = app.rpc("control.project_brief", json!({})).await?;
    assert_eq!(brief["projectState"], "idea_only");
    assert!(
        app.rpc("control.analyze_project", json!({"room":"main"}))
            .await
            .is_err()
    );
    let repo = dir.path().join("repo");
    fs::create_dir_all(repo.join("target"))?;
    fs::write(repo.join("target/ignored"), "x")?;
    fs::write(repo.join("Cargo.toml"), "")?;
    fs::write(repo.join("README.md"), "简".repeat(300))?;
    let room = app.state.register_project(repo.to_str().unwrap())?;
    let args = json!({"room":room,"focus":"数据流边界"});
    let brief = app.rpc("control.project_brief", args.clone()).await?;
    assert_eq!(brief["projectState"], "untouched_project");
    assert_eq!(brief["manifests"], json!(["Cargo.toml"]));
    assert_eq!(brief["topEntries"], json!(["Cargo.toml", "README.md"]));
    assert_eq!(brief["fileCount"], 2);
    assert_eq!(brief["readmeSummary"], "简".repeat(240));
    assert!(trace.0.lock().is_empty());
    app.state
        .set_room_permission(&room, WorkspacePermission::Workspace)?;
    let start = app.rpc("control.analyze_project", args.clone()).await?;
    assert_eq!(start["charter"]["spec"]["kind"], "project_analysis");
    let done = finish(&app, &room, &start).await?;
    let prompt = &trace.0.lock()[0].2.clone();
    for term in ["数据流边界", "Cargo.toml", "README.md", "entry points"] {
        assert!(prompt.contains(term))
    }
    let brief = app.rpc("control.project_brief", args).await?;
    assert_eq!(brief["projectState"], "worked_project");
    assert_eq!(brief["runCount"], 1);
    let response = app
        .rpc(
            "control.explain",
            json!({"room":room,"targetKind":"proposal","targetId":"codex","question":"理由？"}),
        )
        .await?;
    assert_eq!(response["explanations"][0]["answeredBy"], "codex");
    assert_eq!(response["runId"], done["runId"]);
    Ok(())
}

#[tokio::test]
async fn explanations_preserve_history_and_legacy_defaults() -> Result<()> {
    let (_dir, app, trace) = fixture()?;
    let mut old = idea(&app).await?;
    let params = json!({"targetKind":"work_item","targetId":"wi-1","question":"解释预热"});
    let first = app.rpc("control.explain", params.clone()).await?;
    assert_eq!(
        first["explanations"][0]["answeredBy"],
        old["workItems"][0]["status"]["claimedBy"]
    );
    let (a, b) = tokio::join!(
        app.rpc("control.explain", params.clone()),
        app.rpc("control.explain", params)
    );
    a?;
    b?;
    let read = app.rpc("control.snapshot", json!({})).await?;
    assert_eq!(read["explanations"].as_array().unwrap().len(), 3);
    assert_eq!(
        read["charter"]["meta"]["resourceVersion"],
        old["charter"]["meta"]["resourceVersion"].as_u64().unwrap() + 3
    );
    assert!(trace.0.lock().last().unwrap().2.contains("阶段记录"));
    assert!(
        app.rpc(
            "control.explain",
            json!({"question":"why","targetKind":"work_item","targetId":"invalid"})
        )
        .await
        .is_err()
    );
    for key in ["explanations", "parentRunId", "revisedTarget"] {
        old.as_object_mut().unwrap().remove(key);
    }
    old["charter"]["spec"]
        .as_object_mut()
        .unwrap()
        .remove("kind");
    let parsed: RunSnapshot = serde_json::from_value(old)?;
    assert_eq!(parsed.charter.spec.kind, "goal");
    assert!(parsed.explanations.is_empty());
    Ok(())
}

#[tokio::test]
async fn incremental_branches_only_recompute_affected_artifacts() -> Result<()> {
    let (_dir, app, trace) = fixture()?;
    let base = idea(&app).await?;
    let parent = &base["runId"];
    for (kind, id, first) in [
        ("work_item", "wi-1", Stage::Work),
        ("delivery", "result", Stage::Delivery),
        ("proposal", "prop-codex", Stage::Proposal),
        ("rfc", "shared", Stage::Rfc),
        ("charter", "goal", Stage::Proposal),
    ] {
        trace.0.lock().clear();
        let start = app
            .rpc(
                "control.revise_stage",
                json!({"runId":parent,"targetKind":kind,"targetId":id,"instruction":"增加证据"}),
            )
            .await?;
        assert_ne!(&start["runId"], parent);
        assert_eq!(&start["parentRunId"], parent);
        assert_eq!(start["revisedTarget"], format!("{kind}:{id}"));
        let done = finish(&app, "main", &start).await?;
        let calls = trace.0.lock();
        assert_eq!(calls[0].0, first);
        assert!(calls[0].2.contains("增加证据"));
        assert_eq!(done["delivery"]["meta"]["generation"], 2);
        match kind {
            "work_item" => {
                assert_eq!(done["proposals"], base["proposals"]);
                assert_eq!(done["rfc"], base["rfc"]);
                assert_eq!(done["workItems"][1], base["workItems"][1]);
                assert!(
                    calls[0].2.contains(
                        base["workItems"][0]["status"]["finalMarkdown"]
                            .as_str()
                            .unwrap()
                    )
                );
                for index in [0, 2] {
                    assert_eq!(done["workItems"][index]["meta"]["generation"], 2);
                    assert!(
                        calls
                            .iter()
                            .any(|c| c.0 == Stage::Work && c.1 == format!("wi-{}", index + 1))
                    );
                }
                assert!(calls.iter().all(|c| !matches!(
                    c.0,
                    Stage::Proposal | Stage::Critique | Stage::Rfc
                ) && c.1 != "wi-2"));
                assert_eq!(calls.last().unwrap().0, Stage::Delivery);
            }
            "delivery" => {
                assert_eq!(calls.len(), 1);
                assert_eq!(done["workItems"], base["workItems"]);
            }
            "proposal" => {
                assert_eq!(calls.iter().filter(|c| c.0 == Stage::Proposal).count(), 1);
                assert_eq!(done["proposals"][0], base["proposals"][0]);
                assert_eq!(done["proposals"][1]["meta"]["generation"], 2);
                assert!(calls[0].2.contains("配对样本"));
            }
            "rfc" => assert_eq!(
                done["rfc"]["status"]["critiques"],
                base["rfc"]["status"]["critiques"]
            ),
            _ => assert_eq!(done["charter"]["meta"]["generation"], 2),
        }
    }
    assert_eq!(
        app.rpc("control.snapshot", json!({"runId":parent})).await?,
        base
    );
    Ok(())
}

#[tokio::test]
async fn blueprint_becomes_a_committed_project() -> Result<()> {
    let (dir, app, _) = fixture()?;
    let run = idea(&app).await?;
    let path = dir.path().join("blueprint");
    let params = json!({"path":path,"sourceRoom":"main","runId":run["runId"]});
    let result = app
        .rpc("control.materialize_project", params.clone())
        .await?;
    assert_eq!(result["room"], app.current());
    assert_eq!(result["runId"], run["runId"]);
    let migrated = app
        .rpc("control.snapshot", json!({"room":app.current()}))
        .await?;
    assert_eq!(migrated["runId"], run["runId"]);
    assert_eq!(
        migrated["charter"]["spec"]["cwd"],
        result["project"]["path"]
    );
    let git = rt_infra::git::GitRepo::new(&path);
    assert_eq!(
        git.command(&["show", "HEAD:BLUEPRINT.md"]).await?,
        run["delivery"]["status"]["unifiedMarkdown"]
    );
    assert!(git.command(&["status", "--porcelain"]).await?.is_empty());
    assert!(
        app.rpc("control.materialize_project", params)
            .await
            .is_err()
    );
    let brief = app
        .rpc("control.project_brief", json!({"room":app.current()}))
        .await?;
    assert_eq!(brief["gitBranch"], "main");
    assert_eq!(brief["projectState"], "worked_project");
    Ok(())
}

#[tokio::test]
async fn explanation_survives_live_writes() -> Result<()> {
    let (_dir, app, _) = fixture()?;
    let run = app.rpc("control.start", json!({"goal":"并发说明"})).await?;
    let revision = json!({"targetKind":"charter","targetId":"goal","instruction":"新版"});
    assert!(app.rpc("control.revise_stage", revision).await.is_err());
    let explanation = app
        .rpc(
            "control.explain",
            json!({"targetKind":"charter","targetId":"goal","question":"说明目标"}),
        )
        .await?;
    assert_eq!(explanation["running"], true);
    let completed = finish(&app, "main", &run).await?;
    assert_eq!(completed["explanations"], explanation["explanations"]);
    assert_eq!(completed["explanations"][0]["question"], "说明目标");
    Ok(())
}
mod unpassed;
