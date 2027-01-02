use crate::{
    AppService,
    plans::{Branch, Plan},
    repairs::Unfinished,
};
use anyhow::{Result, ensure};
use rt_infra::git::GitRepo;
use rt_plan::{scheduler::*, schema};
use rt_protocol::*;

use rt_infra::storage::PlanLease;
use std::path::Path;
use tokio::sync::MutexGuard;
use tokio_util::sync::CancellationToken;
// Own the cancellation slot through git preflight and execution, including early exits.
struct Execution {
    service: AppService,
    room: String,
    cancel: CancellationToken,
    lease: Option<PlanLease>,
}
impl Drop for Execution {
    fn drop(&mut self) {
        let mut plans = self.service.plans.lock();
        drop(self.lease.take());
        plans.remove(&self.room);
        drop(plans);
        self.service.notify(&self.room);
    }
}
impl AppService {
    pub(crate) async fn start_plan(
        &self,
        mut plan: Plan,
        guard: MutexGuard<'_, ()>,
        lease: PlanLease,
    ) -> Result<()> {
        plan.automation.lease_revision = lease.revision;
        let execution = Execution {
            lease: Some(lease),
            service: self.clone(),
            room: plan.room.clone(),
            cancel: self.plans.lock().entry(plan.room.clone()).or_default().clone(),
        };
        schema::validate(Path::new(&plan.repo), &mut plan.spec, false)?;
        ensure!(
            schema::spec_hash(&plan.spec, &plan.base, &plan.runner)? == plan.spec_hash,
            "计划已变化"
        );
        // Cooldowns change during a run, so every attempt looks them up again.
        let members = self.configured_members(&plan.room)?;
        let git = GitRepo::new(&plan.repo);
        drop(guard);
        let head = tokio::select! {
            _ = execution.cancel.cancelled() => anyhow::bail!("计划已停止"),
            head = git.snapshot_head() => head?,
        };
        ensure!(
            head == plan.base && git.command(&["branch", "--show-current"]).await? == plan.target,
            "基线已变化"
        );
        ensure!(!execution.cancel.is_cancelled(), "计划已停止");
        if plan.branch.is_none() {
            let quotas = self.quota.read().clone();
            let configs = rt_providers::config::load(&self.data_dir)?;
            let estimate =
                forecast_with_history(&plan.spec, &members, &quotas, &configs, &plan.automation.drafting)?;
            for (name, cost) in estimate.cost {
                if let Some(reading) = quotas.get(&name) {
                    ensure!(allowed(reading.remaining_percent, cost, false), "额度不足，等待重置");
                }
            }
            let name = format!("roundtable/{}", uuid::Uuid::new_v4());
            plan.branch = Some(Branch {
                name,
                commit: plan.base.clone(),
                state: "building".into(),
                target: plan.target.clone(),
            });
        }
        if plan.status == "draft" && plan.automation.approval["by"] == "auto" {
            ensure!(
                crate::draft_review::still_independent(&plan.automation.draft_review, &members),
                "审稿成员已变化"
            );
            ensure!(
                !plan.target.is_empty() && git.command(&["status", "--porcelain"]).await?.is_empty(),
                "自动批准需要干净的项目分支"
            );
            ensure!(self.state.automation(&plan.room)? == (true, true), "自动批准已关闭");
        }
        plan.status = "running".into();
        plan.error.clear();
        // Running again ends every wait of this room, including a newer draft that never finished.
        let ended = [WaitKind::Plan, WaitKind::Draft];
        let revision = Some(plan.automation.lease_revision);
        self.state.commit_plan(&plan.room, revision, &plan, None, &ended)?;
        self.drop_checkpoints(&plan.room, WaitKind::Draft, None);
        self.notify(&plan.room);
        tokio::spawn(async move {
            let cancel = &execution.cancel;
            let service = &execution.service;
            let mut result = service.build(&mut plan, &members, cancel).await;
            if let Ok(end) = &mut result
                && !end.pauses.is_empty()
                && !cancel.is_cancelled()
            {
                let paused = service.pause_plan(&mut plan, std::mem::take(&mut end.pauses), end.blocked.take());
                if paused.is_ok() {
                    // A stop that arrived while this was written found no wait to remove.
                    if cancel.is_cancelled() {
                        let _ = service.drop_plan_waits(&plan.room);
                    }
                    drop(execution);
                    return;
                }
                result = paused.map(|()| Unfinished::default());
            }
            // A finished plan stays finished, even when the stop came at the last moment.
            if result.as_ref().is_ok_and(|end| !end.pauses.is_empty()) {
                result = Err(anyhow::anyhow!("计划已停止"));
            }
            if let Err(error) = result {
                plan.settle();
                plan.error = error.to_string();
                plan.status = if cancel.is_cancelled() || plan.error.starts_with("自动模式已关闭") {
                    "stopped"
                } else {
                    "blocked"
                }
                .into();
            } else {
                plan.status = "done".into();
            }
            if service.save_plan(&plan).is_ok() && plan.status == "done" {
                service.drop_checkpoints(&plan.room, WaitKind::Plan, None);
            }
            drop(execution);
        });
        Ok(())
    }
    async fn build(
        &self,
        plan: &mut Plan,
        members: &[MemberRecord],
        cancel: &CancellationToken,
    ) -> Result<Unfinished> {
        ensure!(!cancel.is_cancelled(), "计划已停止");
        let path = self.ready(plan).await?;
        let unfinished = self.run_tasks(plan, members, &path, cancel).await?;
        if !unfinished.pauses.is_empty() {
            return Ok(unfinished);
        }
        let branch = plan.branch.as_mut().unwrap();
        branch.state = "open".into();
        // Every task is delivered, so a worktree that cannot be removed is only worth a note.
        if crate::worktree_heal::retire(&plan.repo, &self.data_dir, &branch.name).await.is_err() {
            plan.automation.log.push("交付工作树未能清理".into());
        }
        Ok(unfinished)
    }
}
