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
        WaitKind::Plan => status == "stopped" && version.as_u64().is_some_and(|number| number.to_string() == wait.target),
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
    let needs = !approving
        && !paused
        && (wait.is_some() || matches!(status, "blocked" | "failed" | "stopped" | "draft"));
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
        mut prompt: String,
        writing: bool,
        review: bool,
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
            self.app.state.record_call(&peer.room, phase)?;
            self.app.notify(&peer.room);
            self.count.fetch_add(1, Ordering::Relaxed);
            let result = self.app.invoke(peer, req, self.cancel.clone()).await;
            match result {
                // Keeps the reset time, which the text does not have.
                Err(e) if e.is::<QuotaExhausted>() => return Err(self.exhausted(peer, review, e)),
                Err(e) => {
                    let msg = clean(&self.configs, e.to_string());
                    let kind = Kind::provider(&msg);
                    if kind != Kind::Temporary || faults >= 2 {
                        return Err(Failure(kind, msg).into());
                    }
                    faults += 1;
                    tokio::select! {
                        _=self.cancel.cancelled()=>anyhow::bail!("计划已停止"),
                        _=tokio::time::sleep(std::time::Duration::from_millis(250*faults))=>{}
                    }
                }
                Ok(text) if review && verdict(&text).is_none() => {
                    if malformed >= 2 {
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
