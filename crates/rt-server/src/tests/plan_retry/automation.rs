mod resume;
use super::*;
use std::fs;

struct AutoPeer(&'static str, &'static str, Log);
impl ProviderAdapter for AutoPeer {
    fn metadata(&self) -> ProviderMetadata {
        Simulated(self.0, None).metadata()
    }
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async { Ok(true) })
    }
    fn list_models(&self, _: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn build_invocation(&self, _: &Request) -> Result<Invocation> {
        unreachable!()
    }
    fn invoke(&self, r: Request, cancel: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            let mode = self.1;
            let prompt = &r.prompt;
            self.2.lock().push(prompt.clone());
            assert!(matches!(r.session, SessionMode::Ephemeral));
            if prompt.starts_with("只返回 JSON") {
                if mode == "heal" && !prompt.contains("校验错误") {
                    return Ok("invalid".into());
                }
                let path = if mode == "ci" {
                    ".github/workflows/test.yml"
                } else {
                    "result.txt"
                };
                let mut tasks = vec![json!({"id":"one","title":"one","acceptance":"correct","files":[path]})];
                if mode == "heal" {
                    tasks[0]["checks"] = json!([{"name":"quality","expect":"new",
                        "script":"import fs from 'node:fs'; if (!fs.existsSync('result.txt') || fs.readFileSync('result.txt','utf8') !== 'fixed') { console.error('expected fixed');process.exit(1) }"}]);
                }
                if matches!(mode, "dag" | "stop" | "budget") {
                    tasks.push(
                        json!({"id":"two","title":"two","acceptance":"independent","files":["other.txt"]}),
                    );
                    tasks.push(json!({"id":"three","title":"three","acceptance":"later","files":["later.txt"],"deps":["one"]}));
                }
                return Ok(json!({"goal":"write","tasks":tasks}).to_string());
            }
            if prompt.starts_with("独立审阅") {
                if mode == "dispute" {
                    return Ok("[DISPUTE] missing".into());
                }
                if mode == "format" {
                    let n = self.2.lock().iter().filter(|s| s.starts_with("独立审阅")).count();
                    match n {
                        1 => anyhow::bail!("temporary timeout"),
                        2 | 3 => return Ok("no tag".into()),
                        _ => {}
                    }
                }
                if mode == "heal" {
                    assert!(prompt.contains("expected fixed"))
                }
                return Ok("[OK] approved".into());
            }
            let other = prompt.contains("other.txt");
            if r.permission == WorkspacePermission::Workspace {
                let file = r.cwd.join(if other {
                    "other.txt"
                } else if prompt.contains("later.txt") {
                    "later.txt"
                } else {
                    "result.txt"
                });
                if mode == "stop" && other && !self.2.lock().iter().any(|s| s == "resumed") {
                    self.2.lock().push("resumed".into());
                    cancel.cancelled().await;
                    anyhow::bail!("已取消")
                }
                if matches!(mode, "four" | "budget") {
                    let n = self
                        .2
                        .lock()
                        .iter()
                        .filter(|s| s.starts_with("实现以下任务"))
                        .count();
                    fs::write(file, format!("version {n}"))?;
                    return Ok("done".into());
                }
                if mode == "heal" && prompt.contains("上次未通过原因") {
                    assert_eq!(fs::read_to_string(&file)?, "first");
                    assert!(prompt.contains("expected fixed"));
                    fs::write(file, "fixed")?;
                } else {
                    fs::write(file, "first")?;
                }
                return Ok("done".into());
            }
            if matches!(mode, "four" | "budget") {
                let n = self.2.lock().iter().filter(|s| s.starts_with("复核任务")).count();
                return Ok([
                    "[DISPUTE] alpha",
                    "[DISPUTE] beta",
                    "[DISPUTE] gamma",
                    "[OK] done",
                ][(n - 1) % 4]
                    .into());
            }
            if mode == "dag" && prompt.contains("result.txt") && !prompt.contains("take over") {
                return Ok("[DISPUTE] missing".into());
            }
            Ok("[OK_WITH_NOTES] optional".into())
        })
    }
}

struct Fixture {
    _dir: tempfile::TempDir,
    app: AppService,
    room: String,
    repo: String,
}
impl Fixture {
    async fn new(mode: &'static str) -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let (mut app, log, room, repo) = setup_project(dir.path()).await?;
        let mut registry = ProviderRegistry::default();
        for id in ["codex", "claude"] {
            registry.register(Arc::new(AutoPeer(id, mode, log.clone())))
        }
        app = AppService::with_registry(&app.data_dir, registry)?;
        if mode == "single" {
            let mut members = app.state.load_members(&room)?;
            members.truncate(1);
            app.state.save_members(&room, &members)?;
        }
        Ok(Self {
            _dir: dir,
            app,
            room,
            repo,
        })
    }
    async fn start(&self, allow: bool) -> Result<Plan> {
        let room = &self.room;
        let snapshot = self
            .app
            .rpc(
                "studio.command",
                json!({"domain":"workspace","payload":{
                    "action":"set_auto_mode","room":room,"enabled":true
                }}),
            )
            .await?;
        assert_eq!(snapshot["metadata"]["automation"]["allowAutoApprove"], false);
        if allow {
            self.app
                .rpc(
                    "studio.command",
                    json!({"domain":"workspace","payload":{
                        "action":"set_auto_mode","room":room,"allow_auto_approve":true
                    }}),
                )
                .await?;
        }
        self.app.rpc("studio.command",json!({"domain":"plan","payload":{
        "action":"generate_draft","room":room,"repo":self.repo,"goal":"create","auto":true,"test_runner":"node"
    }})).await?;
        settled(&self.app, room).await
    }
    async fn approve(&self, p: &Plan) -> Result<Plan> {
        self.app
            .command(StudioCommand::Plan(PlanCommand::Approve {
                room: self.room.clone(),
                repo: self.repo.clone(),
                version: p.version,
                spec_hash: p.spec_hash.clone(),
                auto: true,
            }))
            .await?;
        settled(&self.app, &self.room).await
    }
}

#[tokio::test]
async fn requires_consent_and_independent_safe_plan() -> Result<()> {
    for mode in ["normal", "ci", "single"] {
        let f = Fixture::new(mode).await?;
        let p = f.start(mode != "normal").await?;
        assert_eq!(p.status, "draft");
        if mode != "single" {
            assert_eq!(p.automation.draft_review["verdict"], "OK");
        }
        if mode == "normal" {
            assert_eq!(f.approve(&p).await?.status, "done");
        }
    }
    Ok(())
}

#[tokio::test]
async fn auto_reviews_repairs_and_preserves_delivery() -> Result<()> {
    let f = Fixture::new("heal").await?;
    let p = f.start(true).await?;
    assert_eq!(p.status, "done", "{} {:?}", p.error, p.automation.log);
    assert_eq!(p.automation.approval["by"], "auto");
    assert_eq!(p.automation.repairs_used, 1);
    assert_eq!(p.tasks[0]["notes"][0], "optional");
    assert_eq!(p.tasks[0]["attempts"].as_array().unwrap().len(), 2);
    assert_eq!(p.branch.unwrap().state, "open");
    assert_eq!(GitRepo::new(&f.repo).snapshot_head().await?, p.base);
    Ok(())
}

#[tokio::test]
async fn stalled_branch_waits_while_independent_branch_commits() -> Result<()> {
    let f = Fixture::new("dag").await?;
    let p = f.start(true).await?;
    assert_eq!(p.status, "blocked");
    assert_eq!(p.tasks[0]["attempt"], 3);
    assert_eq!(p.tasks[1]["state"], "integrated");
    assert_eq!(p.tasks[2]["state"], "waiting_dependency");
    f.app
        .command(StudioCommand::Plan(PlanCommand::DecideBlockedTask {
            room: f.room.clone(),
            choice: PlanTaskDecision::Retry,
            task_id: "*".into(),
            auto: true,
            note: "take over".into(),
        }))
        .await?;
    let done = settled(&f.app, &f.room).await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(done.tasks[1], p.tasks[1]);
    Ok(())
}

#[tokio::test]
async fn mcp_and_second_process_cannot_authorize_or_overwrite() -> Result<()> {
    let f = Fixture::new("normal").await?;
    let args = json!({"room":f.room,"goal":"test","kind":"plan","auto":true});
    f.app.state.set_automation(&f.room, Some(true), Some(true))?;
    assert!(f.app.tool("goal", &args).await.is_err());
    assert!(f.app.tool("converge", &args).await.is_err());
    let other = AppService::open(&f.app.data_dir)?;
    let lease = other.state.plan_lease(&f.room)?;
    let args = json!({"room":f.room,"goal":"test","kind":"plan"});
    assert!(f.app.tool("goal", &args).await.is_err());
    let rev = lease.revision;
    drop(lease);
    assert!(other.state.plan_lease(&f.room)?.revision > rev);
    assert_eq!(f.app.tool("goal", &args).await?["status"], "needs_approval");
    assert_eq!(f.app.load_plan(&f.room)?.status, "draft");
    Ok(())
}
