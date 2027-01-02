//! Runs one task until it is delivered, blocked or has to wait for quota.
use crate::{
    AppService,
    automation::Calls,
    plans::Plan,
    quota::pause::{IMPLEMENTING, Pause, REVIEWING},
    task_rows::{fingerprint, interrupt, no_progress, push},
};
use anyhow::{Context, Result, bail, ensure};
use rt_infra::git::GitRepo;
use rt_plan::{
    checkpoint::{Stamp, TaskStore},
    delivery_guard::{self, Tampered},
    failure::{Kind, clean},
    runner::Repair,
};
use rt_protocol::*;
use rt_providers::{config::Configs, quota::QuotaExhausted};
use serde_json::{Value, json};
use std::{path::Path, time::Instant};

pub(crate) enum TaskEnd {
    Integrated,
    /// Needs a decision. Holds the reason.
    Blocked(String),
    Paused(Box<Pause>),
}

impl AppService {
    pub(crate) fn task_store(&self, plan: &Plan, task: &str, attempt: u64) -> Result<TaskStore> {
        let stamp = Stamp {
            version: plan.version,
            spec_hash: plan.spec_hash.clone(),
            attempt,
            commit: plan.branch.as_ref().context("没有分支")?.commit.clone(),
            author: Default::default(),
        };
        TaskStore::new(&self.data_dir, &plan.room, task, stamp)
    }

    pub(crate) async fn run_task(
        &self,
        plan: &mut Plan,
        (task, mut row): (&PlanTaskSpec, Value),
        members: &[MemberRecord],
        root: &Path,
        (cancel, configs): (&tokio_util::sync::CancellationToken, &Configs),
    ) -> Result<TaskEnd> {
        let git = GitRepo::new(root);
        let id = &task.id;
        let mut repair = Repair::new(configs.clone());
        repair.baseline = plan.automation.remaining.clone();
        repair.scratch = Some(crate::worktree_paths::scratch(&self.data_dir)?);
        repair.full_context = plan.automation.full_context;
        let mut retry = plan.notes.get(id).cloned().unwrap_or_default();
        if let Some(msg) = row["error"].as_str() {
            retry.previous_error = msg.into();
        }
        if retry.previous_error.is_empty() {
            retry.previous_error = repair.baseline.clone();
        }
        loop {
            ensure!(!cancel.is_cancelled(), "计划已停止");
            if delivery_guard::clean(&git, &plan.expected()?).await.is_err() {
                self.heal(plan).await?;
            }
            let interrupted = row["state"] == "interrupted";
            let attempt = row["attempt"].as_u64().unwrap_or(0) + 1;
            let auto = plan.automation.authorized && self.state.automation(&plan.room)?.0;
            let limit = if auto { 4 } else { 2 };
            if plan.automation.authorized && !auto {
                if attempt > 1 && !interrupted {
                    plan.block(&mut row);
                }
                bail!("自动模式已关闭，等待继续")
            }
            if attempt > 1 && !interrupted {
                if attempt > limit || plan.automation.repairs_used >= 8 {
                    plan.block(&mut row);
                    return Ok(TaskEnd::Blocked(retry.previous_error));
                }
                plan.automation.repairs_used += 1;
                row["feedback"] = json!(format!(
                    "自动修复 ({}/{})：{}",
                    attempt - 1,
                    limit - 1,
                    retry.previous_error
                ));
            }
            if interrupted && attempt > 1 && attempt > limit {
                plan.block(&mut row);
                bail!("本次授权的返工预算已耗尽")
            }
            let before = row.clone();
            let mut calls = Calls::new(self, cancel)?;
            calls.features = Some(rt_plan::task_profile::Features::new(task));
            repair.store = Some(self.task_store(plan, id, attempt)?);
            let staff = self.staff(
                task,
                (
                    &row,
                    interrupted || attempt > 1 || row["attempts"].as_array().is_some_and(|a| !a.is_empty()),
                ),
                members,
                &mut repair,
                &calls,
                plan,
            );
            if let Ok(staff) = &staff {
                row["worker"] = json!(staff.worker.who);
                row["reviewer"] = json!(staff.reviewer.who);
            }
            row["attempt"] = json!(attempt);
            row["state"] = json!("working");
            plan.automation.task_id = id.clone();
            plan.automation.attempt = attempt as u32;
            plan.automation.phase = if attempt > 1 { "repairing" } else { "implementing" }.into();
            plan.progress(&row);
            self.save_plan(plan)?;
            let start = Instant::now();
            let result = match staff {
                Ok(staff) => {
                    self.attempt(root, (task, &plan.runner), &staff, (&retry, &mut repair), &calls)
                        .await
                }
                Err(error) => Err(error),
            };
            let elapsed = start.elapsed().as_millis() as u64;
            plan.automation.calls_used += calls.used();
            plan.automation.elapsed_ms += elapsed;
            plan.automation.progressed |= calls.answered();
            plan.automation.log.extend(
                repair
                    .remarks
                    .drain(..)
                    .map(|text| format!("{id}：{}", clean(configs, text))),
            );
            let spent = std::mem::take(&mut *calls.spent.lock());
            if let Some(review) = spent.iter().rev().find(|w| w.kind == "review") {
                row["reviewer"] = json!(review.who);
            }
            let mut record = json!({"work":spent,"attempt":attempt,"calls":calls.used(),"elapsedMs":elapsed,"digest":repair.digest});
            let error = match result {
                Ok(commit) => {
                    plan.automation.remaining.clone_from(&repair.baseline);
                    record["state"] = json!("integrated");
                    push(&mut row, record)?;
                    plan.branch.as_mut().unwrap().commit = commit;
                    row["state"] = json!("integrated");
                    row["notes"] = json!(if repair.notes.is_empty() {
                        vec![]
                    } else {
                        vec![clean(configs, repair.notes.clone())]
                    });
                    for key in ["feedback", "error", "awaitingDecision"] {
                        row.as_object_mut().unwrap().remove(key);
                    }
                    plan.progress(&row);
                    self.save_plan(plan)?;
                    if let Some(store) = &repair.store {
                        let _ = store.clear();
                    }
                    return Ok(TaskEnd::Integrated);
                }
                Err(error) => error,
            };
            if error.is::<Tampered>() && !cancel.is_cancelled() {
                record["state"] = json!("interrupted");
                record["kind"] = json!(Kind::Environment);
                push(&mut row, record)?;
                interrupt(&mut row);
                repair.restart();
                plan.progress(&row);
                plan.automation.log.push(format!("{id} 第 {attempt} 稿期间交付工作树被改动"));
                self.save_plan(plan)?;
                self.heal(plan).await?;
                continue;
            }
            let error = match error.downcast::<QuotaExhausted>() {
                Ok(error) if !cancel.is_cancelled() => {
                    if calls.used() > 0 {
                        record["state"] = json!("interrupted");
                        record["kind"] = json!(Kind::Quota);
                        push(&mut row, record)?;
                    }
                    // The real reason of an earlier rejection stays in `error`.
                    let started = interrupted || attempt > 1 || calls.used() > 0;
                    row["state"] = json!(if started { "interrupted" } else { "pending" });
                    row["attempt"] = json!(attempt - 1);
                    if !started {
                        for key in ["worker", "reviewer"] {
                            if let Some(value) = before.get(key) {
                                row[key] = value.clone();
                            } else if let Some(map) = row.as_object_mut() {
                                map.remove(key);
                            }
                        }
                    }
                    plan.progress(&row);
                    plan.automation.log.push(format!("{id} 第 {attempt} 稿等待额度"));
                    let pause = self.task_pause(id, &calls, &repair, error)?;
                    return Ok(TaskEnd::Paused(Box::new(pause)));
                }
                Ok(error) => error.into(),
                Err(error) => error,
            };
            let kind = Kind::of(&error);
            let msg = clean(configs, error.to_string());
            let stopped = cancel.is_cancelled();
            record["state"] = json!(if stopped { "interrupted" } else { "failed" });
            record["kind"] = json!(kind);
            plan.automation.log.push(format!("{id} 第 {attempt} 稿 {kind:?}"));
            record["error"] = json!(msg);
            record["fingerprint"] = json!(fingerprint(&msg));
            push(&mut row, record)?;
            let stalled = attempt >= 3 && no_progress(&row);
            if stopped {
                if before["error"].is_null() {
                    row["error"] = json!(msg);
                }
                interrupt(&mut row);
                plan.progress(&row);
                bail!("计划已停止")
            }
            row["error"] = json!(msg);
            if !kind.repairable() || stalled || attempt >= limit || plan.automation.repairs_used >= 8 {
                row["feedback"] = json!(if stalled {
                    format!("连续两次无进展：{msg}")
                } else {
                    format!("第 {attempt} 稿未通过：{msg}")
                });
                plan.block(&mut row);
                self.save_plan(plan)?;
                if !kind.repairable() {
                    bail!("{msg}")
                }
                return Ok(TaskEnd::Blocked(msg));
            }
            // Saved before the next attempt looks at the worktree, which can fail on its own.
            row["state"] = json!("pending");
            plan.progress(&row);
            self.save_plan(plan)?;
            retry.previous_error = msg;
        }
    }

    fn task_pause(&self, id: &str, calls: &Calls<'_>, repair: &Repair, error: QuotaExhausted) -> Result<Pause> {
        let (seat, review) = calls.resting.lock().take().context("缺少等待的成员")?;
        let store = repair.store.as_ref().context("缺少断点位置")?;
        let saved = store.load()?;
        let mut seats = vec![seat];
        let kept = match &saved {
            Some(saved) => {
                if saved.stamp.author != seats[0] {
                    seats.push(saved.stamp.author.clone());
                }
                vec![
                    if saved.is_frozen() {
                        "task_frozen"
                    } else {
                        "task_partial"
                    }
                    .to_string(),
                ]
            }
            None => vec![],
        };
        Ok(Pause {
            task_id: Some(id.into()),
            seats,
            stage: if review { REVIEWING } else { IMPLEMENTING }.into(),
            error,
            kept,
        })
    }
}
