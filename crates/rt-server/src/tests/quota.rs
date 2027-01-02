use super::*;
use crate::{automation::Calls, draft_review::still_independent};
use rt_infra::storage::{CheckpointId, Checkpoints, QuotaOutcome};
use rt_providers::quota::QuotaExhausted;

/// Claude answers, Codex is out of quota.
struct Limited(&'static str);
impl ProviderAdapter for Limited {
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
    fn invoke(&self, _: Request, _: CancellationToken) -> Pending<'_, String> {
        Box::pin(async {
            if self.0 == "claude" {
                return Ok(json!({"op":"say","body":"收到"}).to_string());
            }
            let limit = QuotaLimit { reset_at_ms: Some(later()), ..Default::default() };
            Err(QuotaExhausted::new(limit, "private diagnostic").into())
        })
    }
}
fn later() -> i64 {
    chrono::Utc::now().timestamp_millis() + 3_600_000
}
async fn limited(dir: &std::path::Path) -> Result<AppService> {
    let mut registry = ProviderRegistry::default();
    for id in ["claude", "codex"] {
        registry.register(Arc::new(Limited(id)));
    }
    let app = AppService::with_registry(dir, registry)?;
    app.command(StudioCommand::Member(MemberCommand::AutoFormTeam { room: "main".into() })).await?;
    Ok(app)
}

#[tokio::test]
async fn exhausted_account_rests_without_changing_the_member() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = limited(dir.path()).await?;
    let members = app.enabled_members("main")?;
    let seat = |id: &str| members.iter().find(|m| m.runtime == id).unwrap();
    let (claude, codex) = (seat("claude"), seat("codex"));

    app.state.save_plan_state("main", json!({"status":"running","automation":{}}))?;
    let cancel = CancellationToken::new();
    let calls = Calls::new(&app, &cancel)?;
    let error = calls.ask(codex, dir.path(), "实现".into(), true, false).await.unwrap_err();
    assert_eq!(rt_plan::failure::Kind::of(&error), rt_plan::failure::Kind::Quota);
    let limit = error.downcast::<QuotaExhausted>()?;
    assert_eq!(limit.key, "codex/*");

    let snapshot = app.snapshot("main", 0)?;
    let shown = snapshot.peers.iter().find(|m| m.runtime == "codex").unwrap();
    assert_eq!(shown.health, MemberHealth::Cooldown);
    assert_eq!(shown.sleep_until, limit.reset_at_ms);
    assert!(snapshot.peers.iter().any(|m| m.health == MemberHealth::Ok));
    assert!(!json!(snapshot).to_string().contains("private diagnostic"));
    assert!(app.state.load_members("main")?.iter().all(|m| m.health == MemberHealth::Ok));
    let status = app.rpc("quota.status", json!({})).await?;
    assert_eq!(status["accounts"][0]["key"], "codex/*");
    assert_eq!(status["autoResumeQuota"], true);

    // Resting is not a change of identity, but leaving the team is.
    let review = json!({
        "author":claude.who,"authorModel":claude.model,"authorProvider":claude.provider,
        "reviewer":codex.who,"model":codex.model,"reviewerProvider":codex.provider
    });
    let mut current = app.enabled_members("main")?;
    assert!(still_independent(&review, &current));
    current.iter_mut().for_each(|m| m.paused = m.runtime == "codex");
    assert!(!still_independent(&review, &current));

    // The user gets an answer about the quota instead of silence.
    let body = format!("@{} 你好", codex.who);
    app.command(StudioCommand::Discussion(DiscussionCommand::Say { room: "main".into(), body })).await?;
    timeout(Duration::from_secs(3), async {
        while app.snapshot("main", 0).unwrap().events.len() < 2 {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await?;
    assert!(app.snapshot("main", 0)?.events[1].body.contains("额度不足，约"));

    app.rpc("providers.configure", json!({"id":"codex","enabled":false,"apiKey":"sk-new-account"})).await?;
    assert!(app.quota_status()?.accounts.is_empty());
    Ok(())
}

#[tokio::test]
async fn waits_and_setting_are_visible_but_not_offered_to_tools() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = limited(dir.path()).await?;
    let wait: QuotaWait = serde_json::from_value(json!({
        "id":"w","room":"main","kind":"plan","target":"3","quotaKey":"codex/*","state":"resuming"
    }))?;
    app.state.save_wait(&wait)?;
    let metadata = app.snapshot("main", 0)?.metadata;
    assert_eq!(metadata["quotaWaits"][0]["id"], "w");
    assert_eq!(metadata["autoResumeQuota"], true);
    assert_eq!(app.snapshot("other", 0)?.metadata["quotaWaits"], json!([]));

    let mut events = app.subscribe();
    let payload = json!({"action":"set_auto_mode","room":"main","autoResumeQuota":false});
    let result = app.rpc("studio.command", json!({"domain":"workspace","payload":payload})).await?;
    assert_eq!(result["metadata"]["autoResumeQuota"], false);
    assert_eq!(result["metadata"]["automation"]["enabled"], false);
    assert!(events.try_recv().is_ok());

    let files = Checkpoints::open(dir.path())?;
    files.save(&CheckpointId::from(&wait), "state.json", b"{}")?;
    app.clean_quota_records()?;
    assert_eq!(app.state.quota_waits(None)?[0].state, WaitState::Waiting);
    assert!(files.load(&CheckpointId::from(&wait), "state.json")?.is_some());

    assert!(crate::mcp_stdio::NAMES.iter().all(|name| !name.contains("quota")));
    assert!(app.tool("quota.resume", &json!({"room":"main","waitId":"w"})).await.is_err());
    Ok(())
}

#[tokio::test]
async fn convergence_shares_the_same_cooldown() -> Result<()> {
    use rt_control::{Call, Stage, crd::PeerNodeSpec};
    let dir = tempfile::tempdir()?;
    let app = limited(dir.path()).await?;
    let limit = QuotaLimit { reset_at_ms: Some(later()), ..Default::default() };
    let now = chrono::Utc::now().timestamp_millis();
    app.state.settle_quota("claude/*", None, QuotaOutcome::Exhausted(limit), now)?;
    let call = Call {
        workspace_bound: false,
        permission: WorkspacePermission::Read,
        port: None,
        stage: Stage::Proposal,
        peer: PeerNodeSpec { runtime: "claude".into(), ..Default::default() },
        cwd: dir.path().into(),
        prompt: "提案".into(),
        object: "p".into(),
        attempt: 0,
    };
    let error = app.executor.invoke(call, Default::default()).await.unwrap_err();
    assert!(error.is::<QuotaExhausted>());
    Ok(())
}
