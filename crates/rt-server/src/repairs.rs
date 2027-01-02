use crate::{AppService, plans::Plan, quota::pause::Pause, task_loop::TaskEnd};
use anyhow::{Result, bail, ensure};
use rt_plan::{
    failure::{Failure, Kind},
    gates, schema,
};
use rt_protocol::*;
use serde_json::json;
use std::path::Path;
use tokio_util::sync::CancellationToken;

/// How a run ended when it did not finish. Both empty means that every task is delivered.
#[derive(Default)]
pub(crate) struct Unfinished {
    pub blocked: Option<String>,
    pub pauses: Vec<Pause>,
}

impl AppService {
    pub(crate) async fn run_tasks(
        &self,
        plan: &mut Plan,
        members: &[MemberRecord],
        root: &Path,
        cancel: &CancellationToken,
    ) -> Result<Unfinished> {
        let configs = rt_providers::config::load(&self.data_dir)?;
        plan.automation.phase = "baseline".into();
        self.save_plan(plan)?;
        plan.automation.remaining.clear();
        if let Err(e) = gates::baseline(root, &plan.runner, &configs, cancel).await {
            let test = e.downcast_ref::<Failure>().is_some_and(|f| f.0 == Kind::Test);
            ensure!(
                test && (plan.spec.repair_baseline || plan.goal.contains("[修复已有测试]")),
                "基线预检失败：{e}"
            );
            plan.automation.remaining = e.to_string();
            if plan.automation.baseline.is_empty() {
                plan.automation.baseline = e.to_string();
            }
            plan.automation
                .log
                .push("已记录原有失败，交付前须全部通过".into());
        }
        let mut end = Unfinished::default();
        for i in schema::order(&plan.spec)? {
            let task = plan.spec.tasks[i].clone();
            let id = &task.id;
            let mut row = plan
                .tasks
                .iter()
                .find(|t| t["id"] == *id)
                .cloned()
                .unwrap_or_else(|| json!({"id":id,"attempts":[],"notes":[]}));
            match row["state"].as_str() {
                Some("integrated" | "dropped") => continue,
                Some("blocked") => {
                    end.blocked = Some(row["error"].as_str().unwrap_or("任务受阻").to_string());
                    continue;
                }
                _ => {}
            }
            if task.deps.iter().any(|d| {
                !plan
                    .tasks
                    .iter()
                    .any(|t| t["id"] == *d && t["state"] == "integrated")
            }) {
                row["state"] = json!("waiting_dependency");
                plan.progress(&row);
                self.save_plan(plan)?;
                continue;
            }
            ensure!(
                !plan.automation.authorized || self.state.automation(&plan.room)?.0,
                "自动模式已关闭，等待继续"
            );
            if row["state"] == "working" {
                // Restart the unfinished attempt, keeping its already charged budget.
                row["state"] = json!("interrupted");
                row["attempt"] = json!(row["attempt"].as_u64().unwrap_or(1).saturating_sub(1));
            }
            match self.run_task(plan, (&task, row), members, root, (cancel, &configs)).await? {
                TaskEnd::Integrated => {}
                TaskEnd::Blocked(reason) => end.blocked = Some(reason),
                // Tasks that do not depend on this one go on.
                TaskEnd::Paused(pause) => end.pauses.push(*pause),
            }
        }
        if !end.pauses.is_empty() {
            return Ok(end);
        }
        if let Some(reason) = end.blocked {
            bail!("{reason}")
        }
        ensure!(
            plan.spec.tasks.iter().all(|task| {
                plan.tasks.iter().any(|t| {
                    t["id"] == task.id && matches!(t["state"].as_str(), Some("integrated" | "dropped"))
                })
            }),
            "等待前置任务"
        );
        if !plan.automation.baseline.is_empty() {
            gates::baseline(root, &plan.runner, &configs, cancel).await?;
        }
        Ok(end)
    }
}
