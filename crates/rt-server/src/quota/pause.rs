//! Puts interrupted work aside: first the checkpoint, then the plan together with its wait.
use super::policy;
use crate::{AppService, automation::Automation, draft::DraftJob, plans::Plan};
use anyhow::{Context, Result};
use rt_infra::storage::{CheckpointId, Checkpoints};
use rt_plan::checkpoint::Seat;
use rt_protocol::*;
use rt_providers::quota::QuotaExhausted;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

pub(crate) const PLANNING: &str = "planning";
pub(crate) const DRAFT_REVIEW: &str = "draft_review";
pub(crate) const IMPLEMENTING: &str = "implementing";
pub(crate) const REVIEWING: &str = "reviewing";

/// A call that ran into the limit of its account.
pub(crate) struct Pause {
    pub task_id: Option<String>,
    /// Members that have to be the same when the work goes on. The first one waits.
    pub seats: Vec<Seat>,
    pub stage: String,
    pub error: QuotaExhausted,
    pub kept: Vec<String>,
}

/// How often work waited in a row. `progressed` tells that some call succeeded since the last wait.
pub(crate) struct Streak<'a> {
    pub waits: &'a mut u32,
    pub first_wait_ms: &'a mut i64,
    pub progressed: bool,
}
impl<'a> Streak<'a> {
    fn of(automation: &'a mut Automation) -> Self {
        let progressed = std::mem::take(&mut automation.progressed);
        Self {
            waits: &mut automation.waits,
            first_wait_ms: &mut automation.first_wait_ms,
            progressed,
        }
    }
}

/// What the user approved and what the branch held when the plan stopped.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PausedPlan {
    pub spec_hash: String,
    pub repo: String,
    pub base: String,
    pub target: String,
    pub branch: String,
    pub commit: String,
    pub seats: Vec<Seat>,
}
pub(crate) const PLAN_FILE: &str = "plan.json";
pub(crate) const DRAFT_FILE: &str = "draft.json";

impl AppService {
    pub(crate) fn save_checkpoint<T: Serialize>(&self, id: &CheckpointId, file: &str, value: &T) -> Result<()> {
        Checkpoints::open(&self.data_dir)?.save(id, file, &serde_json::to_vec(value)?)
    }
    pub(crate) fn load_checkpoint<T: DeserializeOwned>(&self, id: &CheckpointId, file: &str) -> Result<T> {
        let raw = Checkpoints::open(&self.data_dir)?.load(id, file)?.context("断点缺失，没有自动继续")?;
        serde_json::from_slice(&raw).context("断点无法读取，没有自动继续")
    }
    /// Leftover files are only swept later. They must not fail the work that replaced them.
    pub(crate) fn drop_checkpoints(&self, room: &str, kind: WaitKind, keep: Option<&str>) {
        let result = Checkpoints::open(&self.data_dir).and_then(|files| files.clear(kind, room, keep));
        if let Err(error) = result {
            eprintln!("清理断点失败: {error:#}");
        }
    }

    /// Ends the waits of one kind. Returns false when nothing waited.
    pub(crate) fn remove_waits(&self, room: &str, kind: WaitKind) -> Result<bool> {
        let mut found = false;
        for wait in self.state.quota_waits(Some(room))?.iter().filter(|wait| wait.kind == kind) {
            found |= self.state.remove_wait(room, &wait.id)?;
        }
        Ok(found)
    }

    pub(super) fn wait_for(
        &self,
        (room, kind, target): (&str, WaitKind, &str),
        pause: &Pause,
        streak: Streak,
    ) -> Result<QuotaWait> {
        let now = chrono::Utc::now().timestamp_millis();
        let key = &pause.error.key;
        let account = self.state.quota_cooldowns(now)?.into_iter().find(|account| account.key == *key);
        if streak.progressed || *streak.first_wait_ms == 0 {
            *streak.first_wait_ms = now;
        }
        *streak.waits = policy::count(*streak.waits, streak.progressed, account.is_none());
        // The record can know a later time than this call.
        let limit = account.as_ref().map_or_else(|| pause.error.limit(), |account| account.limit);
        let plan = policy::schedule(
            &limit,
            account.map(|account| account.sleep_until_ms),
            *streak.waits,
            self.state.auto_resume_quota()?,
            now,
            jitter(),
        );
        Ok(QuotaWait {
            id: uuid::Uuid::new_v4().to_string(),
            room: room.into(),
            kind,
            target: target.into(),
            stage: pause.stage.clone(),
            task_id: pause.task_id.clone(),
            who: pause.seats.first().map(|seat| seat.who.clone()).unwrap_or_default(),
            quota_key: key.clone(),
            limit,
            resume_at_ms: plan.resume_at_ms,
            state: plan.state,
            reason: plan.reason.into(),
            kept: pause.kept.clone(),
            waits: *streak.waits,
            first_wait_ms: *streak.first_wait_ms,
        })
    }

    /// Ends a run in which tasks wait. `blocked` is a task that needs the user anyway.
    pub(crate) fn pause_plan(&self, plan: &mut Plan, pauses: Vec<Pause>, blocked: Option<String>) -> Result<()> {
        // Go on as soon as the first account returns.
        let order = |pause: &Pause| (pause.error.billing, pause.error.reset_at_ms.unwrap_or(i64::MAX));
        let pause = pauses.into_iter().min_by_key(order).context("没有等待的任务")?;
        plan.status = if blocked.is_some() { "blocked" } else { "stopped" }.into();
        plan.error = blocked.unwrap_or_else(|| "额度不足，等待恢复".into());
        let branch = plan.branch.as_ref().context("没有分支")?;
        let saved = PausedPlan {
            spec_hash: plan.spec_hash.clone(),
            repo: plan.repo.clone(),
            base: plan.base.clone(),
            target: plan.target.clone(),
            branch: branch.name.clone(),
            commit: branch.commit.clone(),
            seats: pause.seats.clone(),
        };
        let id = CheckpointId {
            kind: WaitKind::Plan,
            room: plan.room.clone(),
            target: plan.version.to_string(),
        };
        self.save_checkpoint(&id, PLAN_FILE, &saved)?;
        let wait = self.wait_for((&plan.room, WaitKind::Plan, &id.target), &pause, Streak::of(&mut plan.automation))?;
        let revision = Some(plan.automation.lease_revision);
        self.state.commit_plan(&plan.room, revision, plan, Some(&wait), &[])
    }

    /// Saves the draft job. `shown` is the plan that the room shows while the draft waits.
    pub(crate) fn pause_draft(&self, job: &mut DraftJob, pause: &Pause, shown: &Value) -> Result<QuotaWait> {
        job.expects = identity(shown);
        job.seats.clone_from(&pause.seats);
        let version = job.version.to_string();
        let wait = self.wait_for((&job.room, WaitKind::Draft, &version), pause, Streak::of(&mut job.automation))?;
        self.save_checkpoint(&CheckpointId::from(&wait), DRAFT_FILE, job)?;
        Ok(wait)
    }

    /// Ends the waits of a plan that the user stopped. Returns false when nothing waited.
    pub(crate) fn drop_plan_waits(&self, room: &str) -> Result<bool> {
        let found = self.remove_waits(room, WaitKind::Plan)? | self.remove_waits(room, WaitKind::Draft)?;
        // Finished drafts of tasks stay, because the plan itself can still be continued.
        self.drop_checkpoints(room, WaitKind::Draft, None);
        Ok(found)
    }
}

/// Enough to notice that another plan took the place of this one.
pub(crate) fn identity(plan: &Value) -> Value {
    json!({"version":plan["version"],"specHash":plan["specHash"]})
}
pub(crate) fn jitter() -> i64 {
    (uuid::Uuid::new_v4().as_u128() % (policy::JITTER_MS as u128 + 1)) as i64
}
