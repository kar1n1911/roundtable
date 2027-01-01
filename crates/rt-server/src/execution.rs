use crate::{
    AppService,
    plans::{Branch, Plan},
    service::request,
};
use anyhow::{Context, Result, ensure};
use rt_infra::git::GitRepo;
use rt_plan::{runner, scheduler::*, schema};
use rt_protocol::{effort::WorkloadStage, *};
use serde_json::json;
use std::path::{Path, PathBuf};
use tokio::sync::MutexGuard;
use tokio_util::sync::CancellationToken;
// Own the cancellation slot through git preflight and execution, including early exits.
struct Execution {
    service: AppService,
    room: String,
    cancel: CancellationToken,
}
impl Drop for Execution {
    fn drop(&mut self) {
        self.service.plans.lock().remove(&self.room);
        self.service.notify(&self.room);
    }
}
impl AppService {
    pub(crate) async fn decide(
        &self,
        room: &str,
        id: &str,
        choice: PlanTaskDecision,
        note: &str,
        guard: MutexGuard<'_, ()>,
    ) -> Result<()> {
        let mut plan = self.load_plan(room)?;
        plan.decide(id, choice, note)?;
        if plan.tasks.iter().any(|t| t["state"] == "blocked") {
            return self.save_plan(&plan);
        }
        self.start_plan(plan, guard).await
    }
    pub(crate) async fn start_plan(&self, mut plan: Plan, guard: MutexGuard<'_, ()>) -> Result<()> {
        schema::validate(Path::new(&plan.repo), &mut plan.spec, false)?;
        ensure!(
            schema::spec_hash(&plan.spec, &plan.base, &plan.runner)? == plan.spec_hash,
            "计划已变化"
        );
        let members = self.enabled_members(&plan.room)?;
        let git = GitRepo::new(&plan.repo);
        let execution = Execution {
            service: self.clone(),
            room: plan.room.clone(),
            cancel: CancellationToken::new(),
        };
        self.plans
            .lock()
            .insert(plan.room.clone(), execution.cancel.clone());
        drop(guard);
        let head = tokio::select! {
            _ = execution.cancel.cancelled() => anyhow::bail!("计划已停止"),
            head = git.snapshot_head() => head?,
        };
        ensure!(head == plan.base, "基线已变化");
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
        plan.status = "running".into();
        plan.error.clear();
        self.save_plan(&plan)?;
        tokio::spawn(async move {
            let cancel = &execution.cancel;
            let service = &execution.service;
            let result = service.build(&mut plan, &members, cancel).await;
            if let Err(error) = result {
                plan.error = error.to_string();
                plan.status = if cancel.is_cancelled() {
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
            git.create_worktree(&path, &branch.name, &plan.base).await?;
        }
        let checkout = GitRepo::new(&path);
        ensure!(
            checkout.snapshot_head().await? == branch.commit
                && checkout.command(&["branch", "--show-current"]).await? == branch.name
                && checkout
                    .command(&["status", "--porcelain"])
                    .await?
                    .is_empty(),
            "工作树已变化"
        );
        for index in schema::order(&plan.spec)? {
            let task = &plan.spec.tasks[index];
            if plan.tasks.iter().any(|item| item["id"] == task.id) {
                continue;
            }
            ensure!(!cancel.is_cancelled(), "计划已停止");
            let outcome = self
                .execute_task(
                    &path,
                    task,
                    &plan.runner,
                    members,
                    cancel,
                    plan.notes.get(&task.id),
                )
                .await;
            match outcome {
                Ok(commit) => {
                    plan.branch.as_mut().unwrap().commit = commit;
                    plan.tasks.push(json!({"id":task.id,"state":"integrated"}));
                    self.save_plan(plan)?;
                }
                Err(error) => {
                    plan.tasks.push(json!({"id":task.id,"state":"blocked","error":error.to_string(),"awaitingDecision":true}));
                    return Err(error);
                }
            }
        }
        git.remove_worktree(&path).await?;
        plan.branch.as_mut().unwrap().state = "open".into();
        Ok(())
    }
    async fn execute_task(
        &self,
        path: &Path,
        task: &PlanTaskSpec,
        runner: &str,
        members: &[MemberRecord],
        cancel: &CancellationToken,
        retry: Option<&runner::TaskRetryContext>,
    ) -> Result<String> {
        let quotas = self.quota.read().clone();
        let worker = worker_for(members, &quotas, task, true).context("执行者额度不足")?;
        let configs = rt_providers::config::load(&self.data_dir)?;
        let reviewer = assign_with_config(
            members,
            &quotas,
            TaskKind::Review,
            Some(worker),
            true,
            &configs,
        )
        .context("复核者额度不足")?;
        let commit = runner::run_task_with_context(
            path,
            task,
            runner,
            cancel,
            retry,
            |root, review, prompt| {
                let member = if review { reviewer } else { worker };
                let mut call = request(
                    member,
                    PathBuf::from(root),
                    prompt,
                    WorkloadStage::Implementation,
                );
                if !review {
                    call.permission = WorkspacePermission::Workspace;
                }
                self.invoke(member, call, cancel.clone())
            },
        )
        .await?;
        let mut readings = self.quota.write();
        for (seat, work) in [(worker, kind(task)), (reviewer, TaskKind::Review)] {
            if let Some(reading) = readings.get_mut(&seat.who) {
                reading.remaining_percent -= rt_providers::profile(&seat.runtime).cost[&work];
            }
        }
        Ok(commit)
    }
}
