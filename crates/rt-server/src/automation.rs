use crate::{AppService, service::request};
use anyhow::{Result, ensure};
use rt_plan::{
    checkpoint::Seat,
    failure::{Failure, Kind, clean, verdict},
};
use rt_protocol::{MemberRecord, QuotaWait, WaitKind, WaitState, effort::WorkloadStage};
use rt_providers::{SessionMode, config, quota::QuotaExhausted};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
};
use tokio_util::sync::CancellationToken;

#[derive(Default, Clone, serde::Serialize, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Automation {
    pub drafting: Vec<rt_plan::balance::Work>,
    pub authorized: bool,
    pub source_run_id: Option<String>,
    pub lease_revision: u64,
    pub repairs_used: u32,
    pub calls_used: u64,
    pub elapsed_ms: u64,
    pub draft_review: Value,
    pub log: Vec<String>,
    pub approval: Value,
    pub phase: String,
    pub task_id: String,
    pub attempt: u32,
    pub baseline: String,
    pub remaining: String,
    /// Waits for quota in a row without progress, and when the first of them began.
    pub waits: u32,
    pub first_wait_ms: i64,
    /// Members may read all tracked files. Plans approved before this existed did not agree to that.
    pub full_context: bool,
    /// How often this run had to restore the delivery worktree.
    #[serde(skip)]
    pub heals: u32,
    /// Some call succeeded since the last wait.
    #[serde(skip)]
    pub progressed: bool,
}
/// The wait that explains why the plan does not move. A blocked task needs the user first.
fn waiting<'a>(status: &str, version: &Value, waits: &'a [QuotaWait]) -> Option<&'a QuotaWait> {
    if matches!(status, "running" | "planning") {
        return None;
    }
    waits.iter().find(|wait| match wait.kind {
        WaitKind::Draft => true,
        WaitKind::Plan => {
            status == "stopped" && version.as_u64().is_some_and(|number| number.to_string() == wait.target)
        }
        _ => false,
    })
}
pub fn snapshot(
    (enabled, allow): (bool, bool),
    plan: Option<&Value>,
    reserved: bool,
    waits: &[QuotaWait],
) -> Value {
    let p = plan.unwrap_or(&Value::Null);
    let status = p["status"].as_str().unwrap_or("idle");
    let a: Automation = serde_json::from_value(p["automation"].clone()).unwrap_or_default();
    let pending = matches!(status, "running" | "planning");
    let approving = reserved && status == "draft";
    let wait = waiting(status, &p["version"], waits).filter(|_| !approving);
    let paused = wait.is_some_and(|wait| wait.state != WaitState::NeedsUser);
    let needs =
        !approving && !paused && (wait.is_some() || matches!(status, "blocked" | "failed" | "stopped" | "draft"));
    json!({"enabled":enabled,"allowAutoApprove":allow,"state":if approving{"planning"}else if paused{"waiting_quota"}else if needs{"awaiting_user"}else{status},
        "phase":if approving{"preflight"}else if pending && !a.phase.is_empty(){a.phase.as_str()}else if let Some(wait)=wait{wait.stage.as_str()}else{status},
        "taskId":a.task_id,"attempt":a.attempt,"attemptLimit":if enabled && a.authorized{4}else{2},
        "repairsUsed":a.repairs_used,"repairLimit":8,"callsUsed":a.calls_used,"elapsedMs":a.elapsed_ms,
        "draftReview":a.draft_review,"log":a.log,"needsUser":needs,"approval":a.approval})
}

pub struct Calls<'a> {
    pub app: &'a AppService,
    pub cancel: &'a CancellationToken,
    pub count: AtomicU64,
    pub spent: parking_lot::Mutex<Vec<rt_plan::balance::Work>>,
    pub features: Option<rt_plan::task_profile::Features>,
    answered: AtomicBool,
    /// The member whose quota ran out, and whether it was asked for a review.
    pub resting: parking_lot::Mutex<Option<(Seat, bool)>>,
    pub configs: config::Configs,
}
impl<'a> Calls<'a> {
    pub fn new(app: &'a AppService, cancel: &'a CancellationToken) -> Result<Self> {
        Ok(Self {
            app,
            cancel,
            count: AtomicU64::new(0),
            spent: Default::default(),
            features: None,
            answered: AtomicBool::new(false),
            resting: Default::default(),
            configs: config::load(&app.data_dir)?,
        })
    }
    pub fn used(&self) -> u64 {
        self.count.load(Ordering::Relaxed)
    }
    /// True once a model answered, which counts as progress.
    pub fn answered(&self) -> bool {
        self.answered.load(Ordering::Relaxed)
    }
    fn exhausted(&self, peer: &MemberRecord, review: bool, error: anyhow::Error) -> anyhow::Error {
        *self.resting.lock() = Some((Seat::from(peer), review));
        error
    }
    /// Fails for a resting account before anything is counted as a call.
    pub fn available(&self, peer: &MemberRecord, review: bool) -> Result<()> {
        match self.app.cooldown(peer)? {
            Some(account) => Err(self.exhausted(peer, review, QuotaExhausted::from(account).into())),
            None => Ok(()),
        }
    }
    pub async fn ask(
        &self,
        peer: &MemberRecord,
        path: &Path,
        prompt: String,
        writing: bool,
        review: bool,
    ) -> Result<String> {
        self.ask_inner(peer, path, prompt, writing, review, false).await
    }
    pub async fn resize(&self, peer: &MemberRecord, path: &Path, prompt: String) -> Result<String> {
        self.ask_inner(peer, path, prompt, false, false, true).await
    }
    pub async fn ask_backup(&self, peer: &MemberRecord, path: &Path, prompt: String) -> Result<String> {
        self.ask_inner(peer, path, prompt, false, true, true).await
    }
    async fn ask_inner(
        &self,
        peer: &MemberRecord,
        path: &Path,
        mut prompt: String,
        writing: bool,
        review: bool,
        once: bool,
    ) -> Result<String> {
        let mut faults = 0;
        let mut malformed = 0;
        loop {
            ensure!(!self.cancel.is_cancelled(), "计划已停止");
            self.available(peer, review)?;
            let mut req = request(
                peer,
                path.into(),
                prompt.clone(),
                if writing || review {
                    WorkloadStage::Implementation
                } else {
                    WorkloadStage::Planning
                },
            );
            req.session = SessionMode::Ephemeral;
            req.workspace_bound = true;
            req.scratch = rt_plan::sandbox::scratch_of(path);
            if review {
                req.reply = rt_providers::ReplyContract::Verdict;
            }
            if writing {
                req.permission = rt_protocol::WorkspacePermission::Workspace;
            }
            let phase = if writing {
                "implementing"
            } else if prompt.starts_with("独立审阅") {
                "draft_review"
            } else if review {
                "reviewing"
            } else {
                "planning"
            };
            let assigned = (review && self.features.is_some()).then_some(peer.who.as_str());
            self.app.state.record_assignment(&peer.room, phase, assigned)?;
            self.app.notify(&peer.room);
            let invocations = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
            req.invocations = Some(invocations.clone());
            let start = std::time::Instant::now();
            let result = self.app.invoke(peer, req, self.cancel.clone()).await;
            let calls = invocations.load(Ordering::Relaxed);
            self.count.fetch_add(u64::from(calls), Ordering::Relaxed);
            if let Some(task) = self.features
                && let Some(reading) = self.app.quota.write().get_mut(&peer.who)
            {
                let kind = if review {
                    rt_protocol::TaskKind::Review
                } else {
                    task.kind()
                };
                reading.remaining_percent -= rt_providers::profile(&peer.runtime).cost[&kind] * f64::from(calls);
            }
            let mut work = rt_plan::balance::Work::new(peer, self.features, review);
            work.elapsed_ms = start.elapsed().as_millis() as u64;
            work.calls = calls;
            work.load *= u64::from(calls);
            if review
                && let Ok(text) = &result
                && let Some((tag, _)) = verdict(text)
            {
                work.verdict = Some(tag.trim_matches(['[', ']']).into());
            }
            if calls > 0 {
                self.spent.lock().push(work);
            }
            match result {
                // Keeps the reset time, which the text does not have.
                Err(e) if e.is::<QuotaExhausted>() => return Err(self.exhausted(peer, review, e)),
                Err(e) if e.is::<rt_providers::IncompleteReply>() => {
                    let gap = e.downcast::<rt_providers::IncompleteReply>()?.0;
                    if writing {
                        return Err(Failure(Kind::Implementation, gap.to_string()).into());
                    }
                    if once || malformed >= if review { 2 } else { 1 } {
                        return Err(Failure(Kind::Format, gap.to_string()).into());
                    }
                    malformed += 1;
                    prompt.push_str(gap.correction());
                }
                Err(e) => {
                    let msg = clean(&self.configs, e.to_string());
                    let kind = Kind::provider(&msg);
                    if once || kind != Kind::Temporary || faults >= 2 {
                        return Err(Failure(kind, msg).into());
                    }
                    faults += 1;
                    tokio::select! {
                        _=self.cancel.cancelled()=>anyhow::bail!("计划已停止"),
                        _=tokio::time::sleep(std::time::Duration::from_millis(250*faults))=>{}
                    }
                }
                Ok(text) if review && verdict(&text).is_none() => {
                    if once || malformed >= 2 {
                        return Err(Failure(Kind::Format, "复核格式无效".into()).into());
                    }
                    malformed += 1;
                    prompt.push_str("\n格式错误，请以 [OK]、[OK_WITH_NOTES] 或 [DISPUTE] 开头。");
                }
                Ok(text) => {
                    self.answered.store(true, Ordering::Relaxed);
                    return Ok(text);
                }
            }
        }
    }
}
