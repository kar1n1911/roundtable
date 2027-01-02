mod concurrency;
mod balance;
mod quota;
use crate::{
    Call, ControlPlane, MockExecutor, PeerExecutor, RunRequest, Stage, crd::*, executor::Response,
    http, seats,
};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
    time::Duration,
};
use tokio::sync::Barrier;
use tokio_util::sync::CancellationToken;

/// The mock with a fault: `Broken` always fails, `Garbled` answers its first review badly,
/// `Paired` needs two proposals at the same time, `Stuck` never answers.
enum Faulty {
    Broken(&'static str),
    Garbled(AtomicBool),
    Paired(Barrier),
    Stuck,
}
impl PeerExecutor for Faulty {
    fn invoke(&self, call: Call, cancel: CancellationToken) -> Response<'_> {
        Box::pin(async move {
            match self {
                Self::Broken(runtime) if call.peer.runtime == *runtime => bail!("登录已失效"),
                Self::Garbled(done)
                    if call.stage == Stage::Critique && !done.swap(true, SeqCst) =>
                {
                    return Ok("not json".into());
                }
                Self::Paired(barrier) if call.stage == Stage::Proposal => {
                    tokio::time::timeout(Duration::from_secs(5), barrier.wait()).await?;
                }
                Self::Stuck => cancel.cancelled().await,
                _ => {}
            }
            MockExecutor.invoke(call, cancel).await
        })
    }
}

fn plane(dir: &std::path::Path, executor: impl PeerExecutor + 'static) -> Arc<ControlPlane> {
    Arc::new(ControlPlane::new(dir.into(), Arc::new(executor)))
}
fn request(nodes: &[&str]) -> RunRequest {
    RunRequest {
        goal: "验证缓存收益".into(),
        nodes: Some(nodes.iter().map(|n| n.to_string()).collect()),
        ..Default::default()
    }
}
async fn converge(executor: impl PeerExecutor + 'static, nodes: &[&str]) -> Result<RunSnapshot> {
    let dir = tempfile::tempdir()?;
    let plane = plane(dir.path(), executor);
    let id = plane.start(request(nodes))?.run_id;
    let run = plane.wait(&id).await?;
    assert_eq!(
        run.charter.status.phase,
        "Completed",
        "{:?}",
        run.events.last()
    );
    assert!(!run.running && run.charter.status.finished_at.is_some());
    assert!(!run.delivery.status.unified_markdown.is_empty());
    assert!(run.nodes.iter().all(|n| n.status.active_lease.is_none()));
    Ok(run)
}
fn node<'a>(run: &'a RunSnapshot, name: &str) -> &'a PeerNode {
    run.nodes.iter().find(|n| n.meta.name == name).unwrap()
}
fn reasons(run: &RunSnapshot) -> Vec<&str> {
    run.events.iter().map(|e| e.reason.as_str()).collect()
}

#[tokio::test]
async fn peers_converge_on_one_saved_result() -> Result<()> {
    let dir = tempfile::tempdir()?;
    // Both proposals must be in flight at once to pass the barrier.
    let control = plane(dir.path(), Faulty::Paired(Barrier::new(2)));
    let id = control.start(request(&["claude", "codex"]))?.run_id;
    let run = control.wait(&id).await?;
    assert_eq!(run.charter.status.phase, "Completed");
    assert!(run.proposals.iter().all(|p| p.status.phase == "Submitted"));

    let rfc = &run.rfc.status;
    assert_eq!(rfc.phase, "Ratified");
    assert_eq!(rfc.critiques.len(), 2);
    let disputed = |c: &PeerCritique| c.verdict == "DISPUTE" && c.reviewer != c.target_peer;
    assert!(rfc.critiques.iter().all(disputed));
    assert_eq!(rfc.disputes_resolved[0].topic, "指标");

    assert!(run.work_items.iter().all(|w| w.status.phase == "Integrated"
        && w.status.claimed_by.is_some()
        && w.status.attempts.iter().all(|a| {
            a.review
                .as_ref()
                .is_some_and(|r| r.reviewer_company != a.worker_company)
        })));
    let revised = &run.work_items[0].status;
    assert_eq!(revised.attempts.len(), 2);
    assert_eq!(
        revised.attempts[0].review.as_ref().unwrap().verdict,
        "DISPUTE"
    );
    assert_eq!(revised.attempts[1].review.as_ref().unwrap().verdict, "OK");
    assert_eq!(revised.final_markdown, revised.attempts[1].output_markdown);

    let dependent = run
        .work_items
        .iter()
        .find(|w| w.spec.deps == ["wi-1"])
        .unwrap();
    let consult = &dependent.status.consults[0];
    assert_eq!(consult.to_work_item, "wi-1");
    assert!(consult.from_peer != consult.to_peer && !consult.reply.is_empty());
    let position = |reason: &str, object: &str| {
        run.events
            .iter()
            .position(|e| e.reason == reason && e.object == object)
            .unwrap()
    };
    assert!(position("Integrated", "wi-1") < position("SelfClaimed", &dependent.meta.name));

    let lineage = &run.delivery.status.lineage[0];
    assert_eq!(lineage.source_work_items.len(), 3);
    assert!(!lineage.verified_by.is_empty());
    let file = std::fs::read(dir.path().join(format!("control-runs/main/{id}.json")))?;
    assert_eq!(serde_json::from_slice::<RunSnapshot>(&file)?, run);
    // A new process reads the same result.
    let reopened = plane(dir.path(), MockExecutor);
    assert_eq!(reopened.snapshot(None)?, run);
    assert_eq!(reopened.runs()?[0].phase, "Completed");
    Ok(())
}

#[tokio::test]
async fn broken_node_fails_over_to_seats_of_one_company() -> Result<()> {
    let seats = ["claude-architect", "codex", "claude:skeptic"];
    let run = converge(Faulty::Broken("codex"), &seats).await?;
    let codex = &node(&run, "codex").status;
    assert_eq!(codex.state, "Degraded");
    assert_eq!(codex.last_error.as_deref(), Some("登录已失效"));
    assert!(reasons(&run).contains(&"NodeFailover"));
    assert!(!reasons(&run).contains(&"SinglePeer"));
    assert_eq!(run.proposals[1].status.phase, "Failed");
    assert_eq!(run.rfc.status.critiques.len(), 2);
    let mut critiques = run.rfc.status.critiques.iter();
    assert!(critiques.all(|c| c.reviewer != c.target_peer));
    for attempt in run.work_items.iter().flat_map(|w| &w.status.attempts) {
        assert_ne!(attempt.review.as_ref().unwrap().reviewer, attempt.worker);
        assert_eq!(attempt.worker_company, "anthropic");
    }
    Ok(())
}

#[tokio::test]
async fn healthy_companies_review_each_other() -> Result<()> {
    let run = converge(
        MockExecutor,
        &["claude-architect", "codex", "claude-skeptic"],
    )
    .await?;
    for critique in &run.rfc.status.critiques {
        let author = node(&run, &critique.target_peer);
        assert_ne!(critique.reviewer_company, author.spec.company);
    }
    for attempt in run.work_items.iter().flat_map(|w| &w.status.attempts) {
        assert_ne!(
            attempt.review.as_ref().unwrap().reviewer_company,
            attempt.worker_company
        );
    }
    Ok(())
}

#[tokio::test]
async fn one_unusable_answer_is_retried() -> Result<()> {
    let run = converge(Faulty::Garbled(Default::default()), &["claude", "codex"]).await?;
    assert!(reasons(&run).contains(&"InvalidResponse"));
    assert!(run.nodes.iter().all(|n| n.status.state == "Ready"));
    assert_eq!(run.rfc.status.critiques.len(), 2);
    Ok(())
}

#[test]
fn seats_keep_their_real_company() {
    let nodes = |ids: &[&str]| seats::nodes(ids.iter().map(|s| s.to_string()).collect(), &Default::default());
    let list = nodes(&["claude", "claude:architect", "claude-skeptic", "agy"]).unwrap();
    assert_eq!(list[1].meta.name, "claude-architect");
    assert!(list[..3].iter().all(|n| n.spec.runtime == "claude"
        && n.spec.company == "anthropic"
        && n.spec.model == "claude-opus-5-6"));
    assert_ne!(list[1].spec.role, list[2].spec.role);
    for invalid in [
        &["claude-poet"][..],
        &["other"],
        &[],
        &["claude-skeptic", "claude:skeptic"],
    ] {
        assert!(nodes(invalid).is_err());
    }
}

#[tokio::test]
async fn run_of_a_killed_process_is_shown_as_failed() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let owner = plane(dir.path(), Faulty::Stuck);
    let id = owner.start(request(&["claude", "codex"]))?.run_id;
    assert!(owner.snapshot(None)?.running);
    let saved = owner.snapshot(None)?;
    let observer = plane(dir.path(), MockExecutor);
    assert!(observer.snapshot(None)?.running);
    assert!(observer.start(request(&["claude", "codex"])).is_err());
    assert!(!observer.cancel().await?.running);
    // Reproduce a crash by restoring the last in-flight snapshot without a live owner.
    std::fs::write(
        dir.path().join(format!("control-runs/main/{id}.json")),
        serde_json::to_vec(&saved)?,
    )?;

    let restarted = plane(dir.path(), MockExecutor);
    for run in [restarted.snapshot(None)?, restarted.snapshot(Some(&id))?] {
        assert!(!run.running);
        assert_eq!(run.charter.status.phase, "Failed");
        assert_eq!(run.events.last().unwrap().reason, "Failed");
        assert!(run.nodes.iter().all(|n| n.status.state == "Ready"));
    }
    let summary = &restarted.runs()?[0];
    assert!(summary.phase == "Failed" && summary.finished_at.is_some());

    Ok(())
}

#[tokio::test]
async fn http_starts_streams_and_cancels_runs() -> Result<()> {
    let dir = tempfile::tempdir()?;
    std::fs::write(dir.path().join("index.html"), "demo")?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let base = format!("http://{}", listener.local_addr()?);
    let control = plane(dir.path(), Faulty::Stuck);
    let server = tokio::spawn(http::listen(listener, control, dir.path().into()));
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(6))
        .build()?;
    let get = |path: &str| client.get(format!("{base}{path}")).send();
    let post = |path: &str, body: Value| client.post(format!("{base}{path}")).json(&body).send();

    assert_eq!(get("/").await?.text().await?, "demo");
    assert_eq!(get("/app.js").await?.status(), 404);
    assert_eq!(
        get("/api/demo/runs").await?.json::<Value>().await?,
        json!([])
    );
    let idle: RunSnapshot = get("/api/demo/snapshot").await?.json().await?;
    assert_eq!(idle.charter.status.phase, "Idle");
    assert_eq!(post("/api/demo/cancel", json!({})).await?.status(), 400);
    assert_eq!(
        post("/api/demo/run", json!({"goal":" "})).await?.status(),
        400
    );

    let mut stream = get("/api/demo/events").await?;
    assert_eq!(stream.headers()["content-type"], "text/event-stream");
    let body = json!({"goal":"x","nodes":["claude-architect","codex"]});
    let run: RunSnapshot = post("/api/demo/run", body.clone()).await?.json().await?;
    assert!(run.running);
    assert_eq!(post("/api/demo/run", body).await?.status(), 400);
    let mut events = String::new();
    while !events.contains("event: run.updated") {
        events.push_str(std::str::from_utf8(&stream.chunk().await?.unwrap())?);
    }
    assert!(events.contains(&run.run_id));

    let stopped: RunSnapshot = post("/api/demo/cancel", json!({})).await?.json().await?;
    assert_eq!(stopped.charter.status.phase, "Failed");
    let saved = get(&format!("/api/demo/snapshot?runId={}", run.run_id)).await?;
    assert_eq!(saved.json::<RunSnapshot>().await?, stopped);
    let runs: Vec<RunSummary> = get("/api/demo/runs").await?.json().await?;
    assert_eq!((runs.len(), runs[0].phase.as_str()), (1, "Failed"));
    server.abort();
    Ok(())
}
