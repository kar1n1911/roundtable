use crate::{AppService, automation::Calls, plans::Plan};
use anyhow::{Context, Result, bail, ensure};
use rt_infra::git::GitRepo;
use rt_plan::{
    failure::{Failure, Kind, clean},
    gates,
    runner::Repair,
    schema,
};
use rt_protocol::*;
use serde_json::{Value, json};
use std::{path::Path, time::Instant};
use tokio_util::sync::CancellationToken;

fn fingerprint(message: &str) -> String {
    message
        .split_whitespace()
        .filter(|s| !s.contains("/rt-"))
        .collect::<String>()
        .replace(|c: char| c.is_ascii_digit(), "")
}
fn no_progress(rows: &[Value]) -> bool {
    rows.len() >= 3
        && rows[rows.len() - 3..].windows(2).all(|pair| {
            pair[0]["fingerprint"] == pair[1]["fingerprint"]
                || (pair[0]["digest"] != "" && pair[0]["digest"] == pair[1]["digest"])
        })
}

impl AppService {
    pub(crate) async fn run_tasks(
        &self,
        plan: &mut Plan,
        members: &[MemberRecord],
        root: &Path,
        cancel: &CancellationToken,
    ) -> Result<()> {
        let git = GitRepo::new(root);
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
        let mut blocked = None;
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
                    blocked = Some(row["error"].as_str().unwrap_or("任务受阻").to_string());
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
            let mut repair = Repair::new(configs.clone());
            repair.baseline = plan.automation.remaining.clone();
            let mut retry = plan.notes.get(id).cloned().unwrap_or_default();
            if let Some(msg) = row["error"].as_str() {
                retry.previous_error = msg.into();
            }
            if retry.previous_error.is_empty() {
                retry.previous_error = repair.baseline.clone();
            }
            loop {
                ensure!(!cancel.is_cancelled(), "计划已停止");
                let branch = plan.branch.as_ref().context("没有分支")?;
                ensure!(
                    git.snapshot_head().await? == branch.commit
                        && git.command(&["status", "--porcelain"]).await?.is_empty(),
                    "工作树已变化"
                );
                let attempt = row["attempt"].as_u64().unwrap_or(0) + 1;
                let auto = plan.automation.authorized && self.state.automation(&plan.room)?.0;
                let limit = if auto { 4 } else { 2 };
                if plan.automation.authorized && !auto {
                    if attempt > 1 && row["state"] != "interrupted" {
                        row["state"] = json!("blocked");
                        row["awaitingDecision"] = json!(true);
                        plan.progress(&row);
                    }
                    bail!("自动模式已关闭，等待继续")
                }
                if attempt > 1 && row["state"] != "interrupted" {
                    if attempt > limit || plan.automation.repairs_used >= 8 {
                        row["state"] = json!("blocked");
                        row["awaitingDecision"] = json!(true);
                        plan.progress(&row);
                        blocked = Some(retry.previous_error.clone());
                        break;
                    }
                    plan.automation.repairs_used += 1;
                    row["feedback"] = json!(format!(
                        "自动修复 ({}/{})：{}",
                        attempt - 1,
                        limit - 1,
                        retry.previous_error
                    ));
                }
                if attempt > 1 && row["state"] == "interrupted" && attempt > limit {
                    row["state"] = json!("blocked");
                    row["awaitingDecision"] = json!(true);
                    plan.progress(&row);
                    bail!("本次授权的返工预算已耗尽")
                }
                row["attempt"] = json!(attempt);
                row["state"] = json!("working");
                plan.automation.task_id = id.clone();
                plan.automation.attempt = attempt as u32;
                plan.automation.phase = if attempt > 1 { "repairing" } else { "implementing" }.into();
                plan.progress(&row);
                self.save_plan(plan)?;
                let start = Instant::now();
                let calls = Calls::new(self, cancel)?;
                let result = self
                    .attempt(root, &task, &plan.runner, members, (&retry, &mut repair), &calls)
                    .await;
                let elapsed = start.elapsed().as_millis() as u64;
                plan.automation.calls_used += calls.used();
                plan.automation.elapsed_ms += elapsed;
                let mut record = json!({"attempt":attempt,"calls":calls.used(),"elapsedMs":elapsed,"digest":repair.digest});
                let history = row["attempts"].as_array_mut().context("无效尝试历史")?;
                match result {
                    Ok(commit) => {
                        plan.automation.remaining.clone_from(&repair.baseline);
                        record["state"] = json!("integrated");
                        history.push(record);
                        plan.branch.as_mut().unwrap().commit = commit;
                        row["state"] = json!("integrated");
                        row["notes"] = json!(if repair.notes.is_empty() {
                            vec![]
                        } else {
                            vec![clean(&configs, repair.notes.clone())]
                        });
                        for key in ["feedback", "error", "awaitingDecision"] {
                            row.as_object_mut().unwrap().remove(key);
                        }
                        plan.progress(&row);
                        self.save_plan(plan)?;
                        break;
                    }
                    Err(e) => {
                        let kind = e.downcast_ref::<Failure>().map_or(Kind::Safety, |f| f.0);
                        let msg = clean(&configs, e.to_string());
                        record["state"] = json!(if cancel.is_cancelled() {
                            "interrupted"
                        } else {
                            "failed"
                        });
                        record["kind"] = json!(kind);
                        plan.automation.log.push(format!("{id} 第 {attempt} 稿 {kind:?}"));
                        record["error"] = json!(msg);
                        record["fingerprint"] = json!(fingerprint(&msg));
                        history.push(record);
                        let stalled = attempt >= 3 && no_progress(history);
                        row["error"] = json!(msg);
                        if cancel.is_cancelled() {
                            row["state"] = json!("interrupted");
                            row["attempt"] = json!(attempt - 1);
                            plan.progress(&row);
                            bail!("计划已停止")
                        }
                        if !kind.repairable()
                            || stalled
                            || attempt >= limit
                            || plan.automation.repairs_used >= 8
                        {
                            row["state"] = json!("blocked");
                            row["awaitingDecision"] = json!(true);
                            row["feedback"] = json!(if stalled {
                                format!("连续两次无进展：{msg}")
                            } else {
                                format!("第 {attempt} 稿未通过：{msg}")
                            });
                            plan.progress(&row);
                            self.save_plan(plan)?;
                            if !kind.repairable() {
                                bail!("{msg}")
                            }
                            blocked = Some(msg);
                            break;
                        }
                        retry.previous_error = msg;
                    }
                }
            }
        }
        if let Some(reason) = blocked {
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
        Ok(())
    }
}
impl Plan {
    fn progress(&mut self, row: &Value) {
        if let Some(t) = self.tasks.iter_mut().find(|t| t["id"] == row["id"]) {
            *t = row.clone()
        } else {
            self.tasks.push(row.clone())
        }
    }
}
