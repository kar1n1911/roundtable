mod automation;
use super::*;
use crate::plans::Plan;
use rt_infra::git::GitRepo;
use std::path::Path;

type Log = Arc<parking_lot::Mutex<Vec<String>>>;
struct Peer(&'static str, Log);
impl ProviderAdapter for Peer {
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
    fn invoke(&self, request: Request, _: CancellationToken) -> Pending<'_, String> {
        self.1.lock().push(request.prompt.clone());
        Box::pin(async move {
            let prompt = &request.prompt;
            if prompt.starts_with("只返回 JSON 实施计划") {
                return Ok(json!({"goal":"两个文件","tasks":[
                    {"id":"one","title":"first","acceptance":"a","files":["a.txt"]},
                    {"id":"two","title":"second","acceptance":"b","files":["b.txt"],"deps":["one"]}
                ]})
                .to_string());
            }
            let second = prompt.contains("b.txt");
            if request.permission == WorkspacePermission::Workspace {
                std::fs::write(
                    request.cwd.join(if second { "b.txt" } else { "a.txt" }),
                    "ok",
                )?;
                return Ok("交付".into());
            }
            if second && !prompt.contains("复核须以此为准") {
                return Ok("[DISPUTE] 缺少平台说明".into());
            }
            Ok("[OK]".into())
        })
    }
}

async fn setup_project(dir: &Path) -> Result<(AppService, Log, String, String)> {
    let log = Log::default();
    let mut registry = ProviderRegistry::default();
    for id in ["codex", "claude"] {
        registry.register(Arc::new(Peer(id, log.clone())));
    }
    let repo =
        rt_infra::workspace::open_directory(&dir.join("repo"), DirectoryOpenMode::InitGitRepo)
            .await?;
    let app = AppService::with_registry(dir, registry)?;
    let room = app.state.register_project(&repo)?;
    app.command(StudioCommand::Member(MemberCommand::AutoFormTeam {
        room: room.clone(),
    }))
    .await?;
    Ok((app, log, room, repo))
}

async fn settled(app: &AppService, room: &str) -> Result<Plan> {
    timeout(Duration::from_secs(30), async {
        while app.plans.lock().contains_key(room) {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await?;
    app.load_plan(room)
}

async fn block(app: &AppService, room: &str, repo: &str) -> Result<Plan> {
    app.command(StudioCommand::Plan(PlanCommand::GenerateDraft {
        auto: false,
        room: room.into(),
        repo: repo.into(),
        goal: "两个文件".into(),
        test_runner: "node".into(),
    }))
    .await?;
    let draft = app.load_plan(room)?;
    app.command(StudioCommand::Plan(PlanCommand::Approve {
        auto: false,
        room: room.into(),
        repo: repo.into(),
        version: draft.version,
        spec_hash: draft.spec_hash,
    }))
    .await?;
    let plan = settled(app, room).await?;
    assert_eq!(plan.status, "blocked", "{}", plan.error);
    assert!(plan.error.contains("缺少平台说明"), "{}", plan.error);
    Ok(plan)
}

#[tokio::test]
async fn retry_preserves_commit_and_passes_feedback_to_both_peers() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (app, log, room, repo) = setup_project(dir.path()).await?;
    let blocked = block(&app, &room, &repo).await?;
    assert_eq!(blocked.tasks[1]["attempt"],2);
    assert_eq!(blocked.automation.repairs_used,1);
    let first = blocked.branch.as_ref().unwrap();
    let git = GitRepo::new(&repo);
    assert_eq!(
        git.command(&["show", &format!("{}:a.txt", first.commit)])
            .await?,
        "ok"
    );
    log.lock().clear();
    let decide = |note: &str| {
        StudioCommand::Plan(PlanCommand::DecideBlockedTask {
            auto: false,
            room: room.clone(),
            task_id: "*".into(),
            choice: PlanTaskDecision::Retry,
            note: note.into(),
        })
    };
    for note in ["x\0".to_owned(), "字".repeat(4001)] {
        assert!(app.command(decide(&note)).await.is_err());
    }
    app.command(decide("  只验证本机  ")).await?;
    let done = settled(&app, &room).await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert_eq!(done.spec_hash, blocked.spec_hash);
    assert_eq!(done.tasks[0], blocked.tasks[0]);
    assert_eq!(done.notes["two"].user_note, "只验证本机");
    let branch = done.branch.unwrap();
    assert_eq!(branch.name, first.name);
    assert_eq!(
        git.command(&["rev-parse", &format!("{}^", branch.commit)])
            .await?,
        first.commit
    );
    assert_eq!(git.snapshot_head().await?, blocked.base);
    let calls = log.lock();
    assert_eq!(calls.len(), 2);
    for (prompt, rule) in calls.iter().zip(["必须遵守", "复核须以此为准"]) {
        assert!(prompt.contains("上次未通过原因：复核未通过 [DISPUTE] 缺少平台说明"));
        assert!(prompt.contains(&format!("用户补充备注（{rule}）：只验证本机")));
    }
    Ok(())
}

#[tokio::test]
async fn rewrite_with_or_without_notes_recovers_partial_records() -> Result<()> {
    for status in ["blocked", "failed", "stopped", "cancelled"] {
        for note in ["", "改为独立模块"] {
            let dir = tempfile::tempdir()?;
            let (app, log, room, repo) = setup_project(dir.path()).await?;
            let tree = if status == "blocked" {
                let plan = block(&app, &room, &repo).await?;
                let name = crate::plan_recovery::unfinished(&json!(plan)).unwrap();
                let tree = dir.path().join("worktrees").join(name.replace('/', "-"));
                assert!(tree.is_dir());
                Some(tree)
            } else {
                app.state.save_plan_state(
                    &room,
                    json!({"version":1,"room":room,"repo":repo,
                    "goal":"两个文件","status":status,"error":"模型未应答","runner":"node"}),
                )?;
                None
            };
            let revise = |change: &str| {
                StudioCommand::Plan(PlanCommand::ReviseDraft {
                    auto: false,
                    room: room.clone(),
                    repo: repo.clone(),
                    change: change.into(),
                })
            };
            app.command(revise(note)).await?;
            let draft = app.load_plan(&room)?;
            assert_eq!(draft.version, 2);
            assert_eq!(draft.status, "draft");
            assert!(draft.branch.is_none() && draft.tasks.is_empty());
            assert!(app.command(revise("")).await.is_err());
            let prompt = log.lock().last().unwrap().clone();
            assert!(prompt.contains(&format!(r#""userNote":"{note}""#)));
            assert!(prompt.contains(&format!(r#""previousStatus":"{status}""#)));
            if let Some(tree) = tree {
                assert!(!tree.exists());
                for term in [
                    "previousDraft",
                    "taskProgress",
                    "缺少平台说明",
                    "integrated",
                ] {
                    assert!(prompt.contains(term));
                }
            } else {
                assert!(prompt.contains("模型未应答"));
            }
        }
    }
    Ok(())
}

#[test]
fn retry_all_uses_fresh_feedback_and_legacy_requests_clear_the_note() -> Result<()> {
    let mut plan: Plan = serde_json::from_value(json!({
        "room":"main","version":1,"status":"blocked","goal":"goal","specHash":"hash",
        "repo":"repo","runner":"node","base":"base","target":"main","error":"x","forecast":"",
        "spec":{"goal":"goal","tasks":[{"id":"two","title":"two","acceptance":"ok","files":["b.txt"],"deps":["one"]}]},
        "tasks":[{"id":"one","state":"blocked","error":"check"},{"id":"two","state":"blocked","error":"review"}]
    }))?;
    for id in ["one", "*", ""] {
        assert!(plan.decide(id, PlanTaskDecision::Drop, "").is_err());
        let mut retry = plan.clone();
        retry.decide(id, PlanTaskDecision::Retry, "修订")?;
        assert!(retry.tasks.is_empty());
        assert_eq!(retry.notes["one"].previous_error, "check");
        assert_eq!(retry.notes["two"].previous_error, "review");
        let legacy: PlanCommand = serde_json::from_value(json!({
            "action":"decide_blocked_task","room":"main","task_id":"two","choice":"retry"
        }))?;
        let PlanCommand::DecideBlockedTask {
            task_id,
            choice,
            note,
            ..
        } = legacy
        else {
            unreachable!()
        };
        retry
            .tasks
            .push(json!({"id":"two","state":"blocked","error":"latest"}));
        retry.decide(&task_id, choice, &note)?;
        assert_eq!(retry.notes["two"].previous_error, "latest");
        assert!(retry.notes["two"].user_note.is_empty());
    }
    plan.decide("two", PlanTaskDecision::Drop, "")?;
    assert_eq!(plan.tasks[1]["state"], "dropped");
    assert_eq!(plan.error, "check");
    Ok(())
}
