//! Runs that lose a seat to its quota. Limits come from a fixed queue per seat and stage.
use super::*;
use crate::{Hold, Parking, RoomSettings, Terms};
use rt_providers::{SyncMutex as Mutex, quota::QuotaExhausted};
use std::collections::{HashMap, VecDeque};

const HOUR: i64 = 3_600_000;
type Limits = HashMap<(&'static str, &'static str), VecDeque<bool>>;
#[derive(Default)]
struct Script {
    /// `true` makes the next call of that stage run into the limit.
    limits: Mutex<Limits>,
    log: Mutex<Vec<String>>,
    /// Claude proposes only after Codex ran out.
    order: Option<tokio::sync::Semaphore>,
}
impl Script {
    fn limited(steps: &[(&'static str, &'static str)]) -> Self {
        let script = Self::default();
        for step in steps {
            script.limits.lock().entry(*step).or_default().push_back(true);
        }
        script
    }
    fn hit(&self, runtime: &str, stage: &str) -> bool {
        let mut limits = self.limits.lock();
        let queue = limits.iter_mut().find(|(key, _)| **key == (runtime, stage));
        queue.and_then(|(_, queue)| queue.pop_front()).unwrap_or_default()
    }
    fn count(&self, call: &str) -> usize {
        self.log.lock().iter().filter(|name| name.starts_with(call)).count()
    }
}
#[derive(Clone)]
struct Scripted(Arc<Script>);
impl PeerExecutor for Scripted {
    fn invoke(&self, call: Call, cancel: CancellationToken) -> Response<'_> {
        Box::pin(async move {
            let (script, runtime) = (&self.0, call.peer.runtime.clone());
            let stage = format!("{:?}", call.stage).to_lowercase();
            script.log.lock().push(format!("{runtime} {stage} {}", call.object));
            if let Some(order) = script.order.as_ref().filter(|_| runtime == "claude" && stage == "proposal") {
                tokio::time::timeout(Duration::from_secs(5), order.acquire()).await??.forget();
            }
            if script.hit(&runtime, &stage) {
                if let Some(order) = &script.order {
                    order.add_permits(2);
                }
                let reset = chrono::Utc::now().timestamp_millis() + HOUR;
                let limit = rt_protocol::QuotaLimit { reset_at_ms: Some(reset), ..Default::default() };
                return Err(QuotaExhausted::new(limit, "private diagnostic").into());
            }
            MockExecutor.invoke(call, cancel).await
        })
    }
}

#[derive(Default)]
struct Shelf(Mutex<Option<(String, Terms, Vec<String>)>>);
impl Parking for Shelf {
    fn park(&self, run_id: &str, terms: &Terms, hold: &Hold) -> Result<String> {
        assert!(hold.error.limit().reset_at_ms.is_some());
        *self.0.lock() = Some((run_id.into(), terms.clone(), hold.kept.clone()));
        Ok("w1".into())
    }
    fn forget(&self) -> Result<()> {
        self.0.lock().take();
        Ok(())
    }
}
fn open(dir: &std::path::Path, script: &Arc<Script>, shelf: &Arc<Shelf>) -> Arc<ControlPlane> {
    let mut plane = ControlPlane::new(dir.into(), Arc::new(Scripted(script.clone())));
    plane.parking = Some(shelf.clone());
    Arc::new(plane)
}
async fn ended(plane: &ControlPlane, id: &str) -> Result<RunSnapshot> {
    tokio::time::timeout(Duration::from_secs(10), plane.wait(id)).await?
}

#[tokio::test]
async fn one_company_waits_instead_of_reviewing_itself() -> Result<()> {
    let dir = tempfile::tempdir()?;
    // The proposals of Claude are still running when Codex runs out. They must not be lost.
    let mut script = Script::limited(&[("codex", "proposal")]);
    script.order = Some(tokio::sync::Semaphore::new(0));
    let (script, shelf) = (Arc::new(script), Arc::new(Shelf::default()));
    let plane = open(dir.path(), &script, &shelf);
    let id = plane.start(request(&["claude-architect", "codex", "claude:skeptic"]))?.run_id;
    let run = ended(&plane, &id).await?;

    assert!(!run.running && run.charter.status.finished_at.is_none());
    assert_eq!(run.charter.status.phase, "Proposing");
    let phases: Vec<_> = run.proposals.iter().map(|p| p.status.phase.as_str()).collect();
    assert_eq!(phases, ["Submitted", "Pending", "Submitted"]);
    assert_eq!(node(&run, "codex").status.state, "CoolingDown");
    assert!(node(&run, "codex").status.last_error.as_ref().unwrap().contains("恢复"));
    assert!(run.rfc.status.critiques.is_empty());
    for reason in ["NodeFailover", "Critiquing", "SeatAbsent"] {
        assert!(!reasons(&run).contains(&reason), "{reason}");
    }
    assert_eq!(run.events.last().unwrap().reason, "QuotaWaiting");
    let waiting = run.waiting.clone().unwrap();
    assert_eq!((waiting.who.as_str(), waiting.stage.as_str()), ("codex", "proposal"));
    assert!(!serde_json::to_string(&run)?.contains("private diagnostic"));
    assert_eq!(plane.active_id(), None);
    assert_eq!(shelf.0.lock().as_ref().unwrap().2, ["proposals"]);

    // A new process shows it as waiting and continues the same run.
    let plane = open(dir.path(), &script, &shelf);
    assert_eq!(plane.snapshot(None)?, run);
    assert_eq!(plane.runs()?[0].waiting, run.waiting);
    script.log.lock().clear();
    let terms = shelf.0.lock().as_ref().unwrap().1.clone();
    assert_eq!(plane.resume(&RoomSettings::default(), &id, terms)?.run_id, id);
    let run = ended(&plane, &id).await?;
    assert_eq!((run.run_id.as_str(), run.charter.status.phase.as_str()), (id.as_str(), "Completed"));
    assert!(run.waiting.is_none() && run.delivery.status.absent_seats.is_empty());
    assert!(reasons(&run).contains(&"Resumed"));
    assert_eq!((script.count("codex proposal"), script.count("claude proposal")), (1, 0));
    for critique in &run.rfc.status.critiques {
        assert_ne!(critique.reviewer_company, node(&run, &critique.target_peer).spec.company);
    }
    assert_eq!(run.rfc.status.critiques.len(), 3);
    assert!(shelf.0.lock().is_none());
    Ok(())
}

#[tokio::test]
async fn two_companies_go_on_and_name_the_absent_seat() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let script = Arc::new(Script::limited(&[("codex", "proposal")]));
    let plane = open(dir.path(), &script, &Default::default());
    let id = plane.start(request(&["claude", "codex", "agy"]))?.run_id;
    let run = ended(&plane, &id).await?;
    assert_eq!(run.charter.status.phase, "Completed", "{:?}", run.events.last());
    assert_eq!(run.delivery.status.absent_seats, ["codex"]);
    assert!(run.events.last().unwrap().message.contains("缺席：codex"));
    assert_eq!(reasons(&run).iter().filter(|r| **r == "SeatAbsent").count(), 1);
    assert_eq!(run.proposals[1].status.phase, "Failed");
    assert_eq!((run.rfc.status.critiques.len(), script.count("codex")), (2, 1));
    for attempt in run.work_items.iter().flat_map(|w| &w.status.attempts) {
        assert_ne!(attempt.review.as_ref().unwrap().reviewer_company, attempt.worker_company);
    }
    Ok(())
}

#[tokio::test]
async fn every_later_step_returns_to_where_it_stopped() -> Result<()> {
    for stage in ["critique", "rfc", "work", "consult", "finalize", "review", "delivery"] {
        let dir = tempfile::tempdir()?;
        let script = Arc::new(Script::limited(&[("claude", stage), ("codex", stage)]));
        let shelf = Arc::new(Shelf::default());
        let plane = open(dir.path(), &script, &shelf);
        let id = plane.start(request(&["claude", "codex"]))?.run_id;
        let mut run = ended(&plane, &id).await?;
        // Each company runs out once, so the run waits at least once and at most twice.
        let mut waits = 0;
        while run.waiting.is_some() {
            waits += 1;
            assert!(waits <= 2 && !run.running, "{stage}");
            assert!(run.work_items.iter().all(|w| w.status.phase != "InProgress"), "{stage}");
            let terms = shelf.0.lock().as_ref().unwrap().1.clone();
            plane.resume(&RoomSettings::default(), &id, terms)?;
            run = ended(&plane, &id).await?;
        }
        assert!(waits > 0, "{stage}");
        assert_eq!(run.charter.status.phase, "Completed", "{stage} {:?}", run.events.last());
        assert!(!reasons(&run).contains(&"SinglePeer"), "{stage}");
        // One call per finished step, plus the ones that were refused.
        let refused = reasons(&run).iter().filter(|r| **r == "NodeCoolingDown").count();
        let finished: u32 = run.nodes.iter().map(|n| n.status.completed_calls).sum();
        assert_eq!(script.log.lock().len(), finished as usize + refused, "{stage}");
        assert_eq!(script.count("claude proposal") + script.count("codex proposal"), 2, "{stage}");
    }
    Ok(())
}

#[tokio::test]
async fn cancelled_and_replaced_runs_stop_waiting() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let script = Arc::new(Script::limited(&[("codex", "proposal"), ("codex", "proposal")]));
    let shelf = Arc::new(Shelf::default());
    let plane = open(dir.path(), &script, &shelf);
    let first = plane.start(request(&["claude", "codex"]))?.run_id;
    assert!(ended(&plane, &first).await?.waiting.is_some());
    let second = plane.start(request(&["claude", "codex"]))?.run_id;
    let old = plane.snapshot(Some(&first))?;
    assert!(old.waiting.is_none() && old.charter.status.phase == "Failed");
    assert!(old.events.last().unwrap().message.contains("替代"));
    assert!(ended(&plane, &second).await?.waiting.is_some());
    let terms = shelf.0.lock().as_ref().unwrap().1.clone();

    let stopped = plane.cancel().await?;
    assert_eq!((stopped.run_id.as_str(), stopped.charter.status.phase.as_str()), (second.as_str(), "Failed"));
    assert!(stopped.waiting.is_none() && shelf.0.lock().is_none());
    assert!(plane.resume(&RoomSettings::default(), &second, terms).is_err());
    assert!(plane.cancel().await.is_err());
    Ok(())
}

#[tokio::test]
async fn explanation_reports_the_reset_and_waits_for_nothing() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let script = Arc::new(Script::limited(&[("claude", "explain")]));
    let shelf = Arc::new(Shelf::default());
    let plane = open(dir.path(), &script, &shelf);
    let id = plane.start(request(&["claude", "codex"]))?.run_id;
    let run = ended(&plane, &id).await?;
    let settings = RoomSettings::default();
    let error = plane.explain(&settings, None, "charter", "goal", "为什么？").await.unwrap_err().to_string();
    assert!(error.contains("额度不足，约") && error.contains("恢复"), "{error}");
    assert_eq!(plane.snapshot(None)?, run);
    assert!(shelf.0.lock().is_none());
    Ok(())
}
