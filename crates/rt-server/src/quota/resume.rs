//! Continues waiting work. It extends nothing: whatever the user approved has to be unchanged, and
//! permissions come from the present state of the room, never from the checkpoint.
use super::pause::{DRAFT_FILE, PLAN_FILE, PausedPlan, identity};
use crate::{AppService, draft::DraftJob, drafting::DraftReservation, plans::Plan};
use anyhow::{Context, Result, ensure};
use rt_infra::{
    git::GitRepo,
    storage::{CheckpointId, PlanLease},
};
use rt_plan::{checkpoint::Seat, schema};
use rt_protocol::*;
use serde_json::Value;
use std::path::Path;
use tokio::sync::OwnedMutexGuard;

/// Covers the checks before the start. Afterwards the plan lease guards the work.
const CLAIM_TTL: i64 = 2 * 60_000;
const RETRY_MS: i64 = 60_000;

/// Something else runs in the room. The wait itself is still good.
#[derive(Debug, thiserror::Error)]
#[error("房间忙，请稍后再继续")]
pub(super) struct Busy;

impl AppService {
    pub(crate) fn room_busy(&self, room: &str) -> bool {
        self.plans.lock().contains_key(room) || self.studies.lock().contains_key(room)
    }
    /// A run shares its room with plans and studies, but not with another run.
    pub(super) fn wait_busy(&self, wait: &QuotaWait) -> Result<bool> {
        Ok(match wait.kind {
            WaitKind::Converge => self.control_plane(&wait.room)?.active_id().is_some(),
            _ => self.room_busy(&wait.room),
        })
    }
    pub(super) fn find_wait(&self, room: &str, id: &str) -> Result<QuotaWait> {
        let waits = self.state.quota_waits(Some(room))?;
        waits.into_iter().find(|wait| wait.id == id).context("等待记录已变化")
    }

    /// Returns false when somebody else was faster or the time has not come. `manual` is a click
    /// by the user, which also lets the account be tried before its reset time.
    pub(crate) async fn resume_wait(&self, room: &str, id: &str, manual: bool, now: i64) -> Result<bool> {
        let before = self.find_wait(room, id)?;
        ensure!(!self.wait_busy(&before)?, Busy);
        let Some(wait) = self.state.claim_wait(room, id, manual, now, CLAIM_TTL)? else {
            ensure!(!manual, "正在继续，请稍候");
            return Ok(false);
        };
        self.notify(room);
        let result = match wait.kind {
            WaitKind::Plan => self.resume_plan(&wait, manual, now).await,
            WaitKind::Draft => self.resume_draft(&wait, manual, now).await,
            WaitKind::Study => self.resume_study(&wait, manual, now).await,
            WaitKind::Converge => self.resume_run(&wait, manual, now),
        };
        let Err(error) = result else { return Ok(true) };
        if error.is::<Busy>() {
            self.state.update_wait(room, id, |item| {
                item.state = before.state;
                item.resume_at_ms = if manual { before.resume_at_ms } else { Some(now + RETRY_MS) };
            })?;
            self.notify(room);
        } else {
            self.give_to_user(room, id, &error.to_string())?;
        }
        Err(error)
    }
    /// Keeps the checkpoint. Does nothing when the wait ended in the meantime.
    pub(super) fn give_to_user(&self, room: &str, id: &str, reason: &str) -> Result<()> {
        self.state.update_wait(room, id, |item| {
            item.state = WaitState::NeedsUser;
            item.resume_at_ms = None;
            item.reason = reason.into();
        })?;
        self.notify(room);
        Ok(())
    }

    async fn resume_plan(&self, wait: &QuotaWait, manual: bool, now: i64) -> Result<()> {
        let saved: PausedPlan = self.load_checkpoint(&CheckpointId::from(wait), PLAN_FILE)?;
        let plan = self.load_plan(&wait.room)?;
        self.check_plan(wait, &saved, &plan).await?;
        let lock = self.room_lock(&wait.room);
        let guard = lock.lock().await;
        let lease = self.take_over(wait)?;
        let mut plan = self.load_plan(&wait.room)?;
        ensure!(same_plan(wait, &saved, &plan), "计划已变化");
        if manual {
            plan.automation.waits = 0;
            self.state.wake_quota(&wait.quota_key, now)?;
        }
        self.start_plan(plan, guard, lease).await
    }
    async fn check_plan(&self, wait: &QuotaWait, saved: &PausedPlan, plan: &Plan) -> Result<()> {
        ensure!(
            same_plan(wait, saved, plan)
                && schema::spec_hash(&plan.spec, &plan.base, &plan.runner)? == saved.spec_hash,
            "计划已变化，没有继续"
        );
        self.check_project(&wait.room, (&saved.repo, &saved.base, &saved.target)).await?;
        let reference = format!("refs/heads/{}", saved.branch);
        let commit = GitRepo::new(&saved.repo).command(&["rev-parse", "--verify", &reference]).await;
        ensure!(commit.is_ok_and(|commit| commit == saved.commit), "交付分支已变化，没有继续");
        self.check_seats(&wait.room, &saved.seats)?;
        ensure!(
            !plan.automation.authorized || self.state.automation(&wait.room)?.0,
            "自动模式已关闭，没有继续"
        );
        Ok(())
    }

    async fn resume_draft(&self, wait: &QuotaWait, manual: bool, now: i64) -> Result<()> {
        let mut job: DraftJob = self.load_checkpoint(&CheckpointId::from(wait), DRAFT_FILE)?;
        self.check_project(&wait.room, (&job.repo, &job.base, &job.target)).await?;
        self.check_seats(&wait.room, &job.seats)?;
        ensure!(!job.auto || self.state.automation(&wait.room)?.0, "自动模式已关闭，没有继续");
        let guard = self.room_lock(&wait.room).lock_owned().await;
        let lease = self.take_over(wait)?;
        let current = self.state.load_plan_state::<Value>(&wait.room)?.unwrap_or_default();
        ensure!(identity(&current) == job.expects, "计划已变化，没有继续");
        if manual {
            job.automation.waits = 0;
            self.state.wake_quota(&wait.quota_key, now)?;
        }
        let (app, wait) = (self.clone(), wait.clone());
        tokio::spawn(async move {
            if let Err(error) = app.continue_draft(job, lease, guard).await {
                let _ = app.give_to_user(&wait.room, &wait.id, &error.to_string());
            }
        });
        Ok(())
    }
    async fn continue_draft(&self, job: DraftJob, lease: PlanLease, guard: OwnedMutexGuard<()>) -> Result<()> {
        let old = self.state.load_plan_state::<Value>(&job.room)?.filter(|_| job.revision.is_some());
        let cleanup = old.as_ref().and_then(crate::plan_recovery::unfinished);
        let reservation = DraftReservation::begin(self, &job)?;
        drop(guard);
        self.run_draft(job, lease, reservation, cleanup).await
    }

    /// Call this while holding the room. The user may have acted during the checks.
    fn take_over(&self, wait: &QuotaWait) -> Result<PlanLease> {
        let current = self.find_wait(&wait.room, &wait.id)?;
        ensure!(current.state == WaitState::Resuming, "等待记录已变化");
        ensure!(!self.room_busy(&wait.room), Busy);
        Ok(self.state.plan_lease(&wait.room).map_err(|_| Busy)?)
    }
    async fn check_project(&self, room: &str, (repo, base, target): (&str, &str, &str)) -> Result<()> {
        let project = self.state.get_project_path(room)?;
        ensure!(project.as_deref() == Some(repo) && Path::new(repo).is_dir(), "项目已更换，没有继续");
        let git = GitRepo::new(repo);
        ensure!(
            git.command(&["branch", "--show-current"]).await? == target,
            "项目切换了分支，没有继续"
        );
        ensure!(git.snapshot_head().await? == base, "项目分支有新提交，没有继续");
        Ok(())
    }
    pub(super) fn check_seats(&self, room: &str, seats: &[Seat]) -> Result<()> {
        let members = self.configured_members(room)?;
        for seat in seats {
            ensure!(
                members.iter().any(|m| rt_team::staffing::enabled(m) && seat.matches(m)),
                "成员 {} 已移除、停用或更换模型，没有继续",
                seat.who
            );
        }
        Ok(())
    }
}

fn same_plan(wait: &QuotaWait, saved: &PausedPlan, plan: &Plan) -> bool {
    plan.version.to_string() == wait.target
        && matches!(plan.status.as_str(), "stopped" | "blocked")
        && plan.spec_hash == saved.spec_hash
        && plan.repo == saved.repo
        && plan.branch.as_ref().is_some_and(|branch| {
            branch.state == "building" && branch.name == saved.branch && branch.commit == saved.commit
        })
}
