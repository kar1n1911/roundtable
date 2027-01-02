use crate::{checkpoint::TaskStore, delivery_guard::Tampered, sandbox::Sandbox, steps::Work};
use rt_infra::{Result, ensure};
use rt_protocol::*;
use std::{
    future::Future,
    path::{Path, PathBuf},
};
use tokio_util::sync::CancellationToken;
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TaskRetryContext {
    pub previous_error: String,
    pub user_note: String,
}

impl TaskRetryContext {
    pub(crate) fn feedback(&self, review: bool) -> String {
        let mut text = String::new();
        if !self.previous_error.is_empty() {
            text.push_str(&format!("\n上次未通过原因：{}", self.previous_error));
        }
        if !self.user_note.is_empty() {
            let rule = if review {
                "复核须以此为准"
            } else {
                "必须遵守"
            };
            text.push_str(&format!("\n用户补充备注（{rule}）：{}", self.user_note));
        }
        text
    }
}

pub async fn run_task<Call, Reply>(
    worktree: &Path,
    task: &PlanTaskSpec,
    runner: &str,
    cancel: &CancellationToken,
    call: Call,
) -> Result<String>
where
    Call: Fn(&Path, bool, String) -> Reply,
    Reply: Future<Output = Result<String>>,
{
    run_task_with_context(worktree, task, runner, cancel, None, call).await
}

pub async fn run_task_with_context<Call, Reply>(
    worktree: &Path,
    task: &PlanTaskSpec,
    runner: &str,
    cancel: &CancellationToken,
    retry: Option<&TaskRetryContext>,
    call: Call,
) -> Result<String>
where
    Call: Fn(&Path, bool, String) -> Reply,
    Reply: Future<Output = Result<String>>,
{
    run_attempt(
        worktree,
        task,
        runner,
        cancel,
        retry,
        &mut Repair::default(),
        call,
    )
    .await
}

#[derive(Default)]
pub struct Repair {
    pub(crate) frozen: Option<Sandbox>,
    pub configs: rt_providers::config::Configs,
    pub notes: String,
    pub digest: String,
    pub baseline: String,
    /// Where interrupted work is kept. Without it every attempt starts over.
    pub store: Option<TaskStore>,
    /// Where members work. Without it their copies are in the temporary folder of the system.
    pub scratch: Option<PathBuf>,
    /// The user agreed that members read all tracked files, not only the ones of the task.
    pub full_context: bool,
    /// What happened to a checkpoint, for the log of the plan.
    pub remarks: Vec<String>,
}
impl Repair {
    pub fn new(configs: rt_providers::config::Configs) -> Self {
        Self {
            configs,
            ..Default::default()
        }
    }
    /// The next call goes on from the checkpoint instead of the draft in memory.
    pub fn restart(&mut self) {
        self.frozen = None;
    }
}
pub async fn run_attempt<Call, Reply>(
    worktree: &Path,
    task: &PlanTaskSpec,
    runner: &str,
    cancel: &CancellationToken,
    retry: Option<&TaskRetryContext>,
    repair: &mut Repair,
    call: Call,
) -> Result<String>
where
    Call: Fn(&Path, bool, String) -> Reply,
    Reply: Future<Output = Result<String>>,
{
    ensure!(!cancel.is_cancelled(), "计划已停止");
    repair.digest.clear();
    repair.notes.clear();
    let work = Work::new(worktree, task, runner, cancel, retry).await?;
    let result = run_steps(&work, repair, &call).await;
    // Only an interruption keeps the checkpoint. A rejected draft must not be reviewed again.
    if let (Err(error), Some(store)) = (&result, &repair.store)
        && !cancel.is_cancelled()
        && !error.is::<rt_providers::quota::QuotaExhausted>()
        && !error.is::<Tampered>()
    {
        store.clear()?;
    }
    result
}

async fn run_steps<Call, Reply>(work: &Work<'_>, repair: &mut Repair, call: &Call) -> Result<String>
where
    Call: Fn(&Path, bool, String) -> Reply,
    Reply: Future<Output = Result<String>>,
{
    let saved = match &repair.store {
        // A draft from this process is newer than anything on disk.
        Some(store) if repair.frozen.is_none() => store.load()?,
        _ => None,
    };
    let reused = match &saved {
        Some(saved) => work.reuse(repair, saved).await?,
        None => None,
    };
    let delivery = match reused {
        Some(delivery) => delivery,
        None => {
            let partial = saved.as_ref().filter(|saved| !saved.is_frozen());
            work.implement(repair, partial, call).await?
        }
    };
    let remaining = work.gate(repair, &delivery).await?;
    work.freeze(repair, &delivery);
    work.review(repair, &delivery, call).await?;
    let commit = work.publish(repair, &delivery).await?;
    repair.baseline = remaining;
    Ok(commit)
}
