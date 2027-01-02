use crate::{
    AppService,
    plans::{Branch, Plan},
};
use anyhow::{Context, Result, ensure};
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
        let members = self.enabled_members(&plan.room)?;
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
            let estimate = forecast_with_config(&plan.spec, &members, &quotas, &configs)?;
            for (name, cost) in estimate.cost {
                if let Some(reading) = quotas.get(&name) {
                    ensure!(
                        allowed(reading.remaining_percent, cost, false),
                        "额度不足，等待重置"
                    );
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
            ensure!(
                self.state.automation(&plan.room)? == (true, true),
                "自动批准已关闭"
            );
        }
        plan.status = "running".into();
        plan.error.clear();
        self.save_plan(&plan)?;
        tokio::spawn(async move {
            let cancel = &execution.cancel;
            let service = &execution.service;
            let result = service.build(&mut plan, &members, cancel).await;
            if let Err(error) = result {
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
            let _ = service.save_plan(&plan);
            drop(execution);
        });
        Ok(())
    }
    async fn build(
        &self,
        plan: &mut Plan,
        members: &[MemberRecord],
        cancel: &CancellationToken,
    ) -> Result<()> {
        ensure!(!cancel.is_cancelled(), "计划已停止");
        let branch = plan.branch.as_ref().context("没有分支")?;
        let git = GitRepo::new(&plan.repo);
        let path = std::env::temp_dir().join(branch.name.replace('/', "-"));
        if !path.exists() {
            let reference = format!("refs/heads/{}", branch.name);
            if let Ok(commit) = git.command(&["rev-parse", "--verify", &reference]).await {
                ensure!(commit == branch.commit, "交付分支已变化");
                git.command(&[
                    "worktree",
                    "add",
                    path.to_str().context("工作树路径无效")?,
                    &branch.name,
                ])
                .await?;
            } else {
                ensure!(branch.commit == plan.base, "交付分支不存在");
                git.create_worktree(&path, &branch.name, &plan.base).await?;
            }
        }
        let checkout = GitRepo::new(&path);
        ensure!(
            checkout.snapshot_head().await? == branch.commit
                && checkout.command(&["branch", "--show-current"]).await? == branch.name
                && checkout.command(&["status", "--porcelain"]).await?.is_empty(),
            "工作树已变化"
        );
        self.run_tasks(plan, members, &path, cancel).await?;
        git.remove_worktree(&path).await?;
        plan.branch.as_mut().unwrap().state = "open".into();
        Ok(())
    }
}
