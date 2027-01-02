mod plan_retry;
mod concurrency;
mod lifecycle;
mod providers;
mod quota;
mod quota_resume;
mod control;
mod recovery;
mod transport;
use crate::{config, *};
use anyhow::Result;
use rt_protocol::*;
use rt_providers::*;
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::time::{Duration, sleep, timeout};
use tokio_util::sync::CancellationToken;

#[derive(Default)]
struct DraftGate {
    entered: tokio::sync::Notify,
    release: tokio::sync::Notify,
}

struct Simulated(&'static str, Option<Arc<DraftGate>>);
impl ProviderAdapter for Simulated {
    fn metadata(&self) -> ProviderMetadata {
        ProviderRegistry::with_builtins().get(self.0).unwrap().metadata()
    }
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async { Ok(true) })
    }
    fn list_models(&self, _: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async { Ok(vec!["simulated".into()]) })
    }
    fn build_invocation(&self, _: &Request) -> Result<Invocation> {
        anyhow::bail!("模拟成员无需子进程")
    }
    fn invoke(&self, request: Request, _: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            if request.blind {
                assert!(matches!(request.session, SessionMode::Ephemeral));
                assert_eq!(request.permission, WorkspacePermission::Read);
                let payload: Value = serde_json::from_str(&request.prompt)?;
                let question = payload["question"].as_str().unwrap();
                if question.starts_with("匿名审查") {
                    assert_eq!(payload["materials"].as_object().unwrap().len(), 1);
                    return Ok("[DISPUTE] 核实".into());
                }
                return Ok("匿名本文".into());
            }
            if request.prompt.starts_with("只返回 JSON 实施计划") {
                if let Some(gate) = &self.1 {
                    gate.entered.notify_one();
                    gate.release.notified().await;
                }
                let check =
                    "import {existsSync} from 'node:fs'; if (!existsSync('result.txt')) process.exit(1)";
                return Ok(json!({
                    "goal":"新增文本",
                    "tasks":[{
                        "id":"write","title":"写入","acceptance":"存在文本","files":["result.txt"],
                        "checks":[{"name":"新增文件","expect":"new","script":check}]
                    }]
                })
                .to_string());
            }
            if request.permission == WorkspacePermission::Workspace {
                std::fs::write(request.cwd.join("result.txt"), "完成")?;
                return Ok("已完成".into());
            }
            if request.prompt.starts_with("复核任务") {
                assert!(request.cwd.join("result.txt").is_file());
                return Ok("[OK]".into());
            }
            Ok(json!({"op":"say","body":"收到"}).to_string())
        })
    }
}
async fn setup(dir: &std::path::Path, room: &str) -> Result<AppService> {
    let mut providers = ProviderRegistry::default();
    for id in ["codex", "claude"] {
        providers.register(Arc::new(Simulated(id, None)));
    }
    let app = AppService::with_registry(dir, providers)?;
    app.command(StudioCommand::Member(MemberCommand::AutoFormTeam { room: room.into() })).await?;
    Ok(app)
}
#[tokio::test]
async fn research_publication_and_lineage() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = setup(dir.path(), "main").await?;
    let started = app.tool("research", &json!({"body":"分析"})).await?;
    let result = app.tool("wait_result", &json!({"round":started["round"],"seconds":3})).await?;
    assert_eq!(result["status"], "done");
    let history = app.rpc("studio.history", json!({"room":"main"})).await?;
    assert_eq!(history["items"][0]["phases"], json!(["answer", "review", "verify", "summary"]));
    let source = ContinuationSource {
        round: started["round"].as_str().unwrap().into(),
        phase: "review".into(),
        kind: ContinuationKind::Experiment,
    };
    let (_, inputs) = rt_research::continuation::resolve(&app.board, "main", &source, "")?;
    assert_eq!(inputs.len(), 3);
    assert!(rt_research::continuation::resolve(&app.board, "other", &source, "").is_err());
    Ok(())
}
#[tokio::test]
async fn approval_and_delivery() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let repo =
        rt_infra::workspace::open_directory(&dir.path().join("repo"), DirectoryOpenMode::InitGitRepo)
            .await?;
    let room = rt_infra::workspace::project_room_id(&repo);
    let app = setup(dir.path(), &room).await?;
    app.state.register_project(&repo)?;
    let idea = json!({"room":room,"goal":"新增文件","kind":"plan"});
    let started = app.tool("goal", &idea).await?;
    assert_eq!(started["status"], "needs_approval");
    let brief = app.tool("wait_result", &json!({"room":room,"round":"plan-1"})).await?;
    assert!(!brief.to_string().contains("existsSync"));
    let output = dir.path().join("repo/result.txt");
    let approve = |hash| {
        StudioCommand::Plan(PlanCommand::Approve {
            auto: false,
            room: room.clone(),
            repo: repo.clone(),
            version: 1,
            spec_hash: hash,
        })
    };
    assert!(app.command(approve("wrong".into())).await.is_err());
    assert!(!output.exists());
    app.command(approve(app.load_plan(&room)?.spec_hash)).await?;
    timeout(Duration::from_secs(30), async {
        while app.plans.lock().contains_key(&room) {
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await?;
    let plan = app.load_plan(&room)?;
    assert_eq!(plan.status, "done", "{}", plan.error);
    assert!(!output.exists());
    assert_eq!(app.diff(&room).await?["files"][0]["path"], "result.txt");
    app.command(StudioCommand::Plan(PlanCommand::FastForwardMerge { room, version: 1 })).await?;
    assert_eq!(std::fs::read_to_string(output)?, "完成");
    Ok(())
}
#[tokio::test]
async fn discussion_does_not_loop() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = setup(dir.path(), "main").await?;
    app.tool("ask_team", &json!({"body":"@claude 你好"})).await?;
    let result = app.tool("wait_result", &json!({"round":"discussion-1","seconds":2})).await?;
    assert_eq!(result["events"][0]["who"], "claude");
    assert_eq!(app.snapshot("main", 0)?.events.len(), 2);
    Ok(())
}
#[tokio::test]
async fn drafting_does_not_block_reads_or_other_rooms() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let repo =
        rt_infra::workspace::open_directory(&dir.path().join("repo"), DirectoryOpenMode::InitGitRepo)
            .await?;
    let gate = Arc::new(DraftGate::default());
    let mut providers = ProviderRegistry::default();
    providers.register(Arc::new(Simulated("claude", Some(gate.clone()))));
    let app = AppService::with_registry(dir.path(), providers)?;
    let room = app.state.register_project(&repo)?;
    app.command(StudioCommand::Member(MemberCommand::AutoFormTeam { room: room.clone() })).await?;
    let generate = StudioCommand::Plan(PlanCommand::GenerateDraft {
        auto: false,
        room: room.clone(),
        repo,
        goal: "新增文件".into(),
        test_runner: "node".into(),
    });
    let service = app.clone();
    let mut events = app.subscribe();
    let command = generate.clone();
    let pending = tokio::spawn(async move { service.command(command).await });
    timeout(Duration::from_secs(5), gate.entered.notified()).await?;

    assert!(matches!(events.try_recv()?, ServerEvent::RoomUpdated{room:changed} if changed==room));
    assert_eq!(app.snapshot(&room, 0)?.metadata["plan"]["status"], "planning");
    let limit = Duration::from_millis(500);
    let read = StudioCommand::Discussion(DiscussionCommand::Read { room: room.clone(), after: 0 });
    let snapshot = timeout(limit, app.command(read)).await??;
    assert_eq!(snapshot.room, room);
    let write = StudioCommand::Discussion(DiscussionCommand::Say {
        room: "other".into(),
        body: "独立消息".into(),
    });
    let other = timeout(limit, app.command(write)).await??;
    assert_eq!(other.events[0].body, "独立消息");
    assert!(timeout(limit, app.command(generate)).await?.is_err());
    assert!(!pending.is_finished());

    gate.release.notify_one();
    let completed = timeout(Duration::from_secs(5), pending).await???;
    assert_eq!(completed.metadata["plan"]["status"], "draft");
    stop_slow_revision(&app, &room, &gate).await
}

async fn stop_slow_revision(app: &AppService, room: &str, gate: &DraftGate) -> Result<()> {
    let service = app.clone();
    let draft = app.load_plan(room)?;
    let revise = StudioCommand::Plan(PlanCommand::ReviseDraft {
        auto: false,
        room: room.into(),
        repo: draft.repo,
        change: "修改标题".into(),
    });
    let pending = tokio::spawn(async move { service.command(revise).await });
    timeout(Duration::from_secs(5), gate.entered.notified()).await?;
    assert_eq!(app.snapshot(room, 0)?.metadata["plan"]["status"], "planning");
    let stop = StudioCommand::Plan(PlanCommand::Stop { room: room.into() });
    timeout(Duration::from_millis(500), app.command(stop)).await??;
    assert!(timeout(Duration::from_secs(1), pending).await??.is_err());
    assert!(!app.plans.lock().contains_key(room));
    assert_eq!(app.load_plan(room)?.version, draft.version);
    assert_eq!(app.load_plan(room)?.status, "draft");
    Ok(())
}

#[tokio::test]
async fn read_bypasses_held_mutation_lock() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let _guard = app.room_lock("main").lock_owned().await;
    let read = StudioCommand::Discussion(DiscussionCommand::Read { room: "main".into(), after: 42 });
    let snapshot = timeout(Duration::from_millis(500), app.command(read)).await??;
    assert_eq!(snapshot.cursor, 42);
    Ok(())
}

#[tokio::test]
async fn native_materials_and_presets() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let doc = dir.path().join("报告.docx");
    let notes = dir.path().join("notes.md");
    std::fs::write(&doc, include_bytes!("tests/report.docx"))?;
    std::fs::write(&notes, format!("开头{}结尾", "中".repeat(18000)))?;
    let result = app.rpc("materials.extract", json!({"paths":[doc, notes]})).await?;
    let materials = &result["materials"];
    assert_eq!(materials[0]["name"], "报告.docx");
    assert_eq!(materials[0]["text"], "圆桌 & Rust\n");
    assert_eq!(materials[0]["clipped"], false);
    let excerpt = materials[1]["text"].as_str().unwrap();
    assert_eq!(excerpt.chars().count(), 16000);
    assert!(excerpt.starts_with("开头") && excerpt.ends_with("结尾"));
    assert_eq!(materials[1]["clipped"], true);

    let result = app.rpc("templates.presets", json!({})).await?;
    let presets = result["presets"].as_array().unwrap();
    assert_eq!(presets.len(), 13);
    for entry in presets {
        let mut expected = entry.clone();
        let exported = expected.as_object_mut().unwrap().remove("json").unwrap();
        assert_eq!(serde_json::from_str::<Value>(exported.as_str().unwrap())?, expected);
        assert_eq!(entry["version"], 1);
    }
    Ok(())
}
