use crate::{
    gates,
    sandbox::{Sandbox, copy_file},
    schema,
};
use rt_infra::{Result, ensure, git::GitRepo};
use rt_protocol::*;
use std::{future::Future, path::Path};
use tokio_util::sync::CancellationToken;
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TaskRetryContext {
    pub previous_error: String,
    pub user_note: String,
}

impl TaskRetryContext {
    fn feedback(&self, review: bool) -> String {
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
    let feedback = |review| retry.map(|c| c.feedback(review)).unwrap_or_default();
    let git = GitRepo::new(worktree);
    let tracked = git.list_tracked_files().await?;
    let files: Vec<_> = tracked
        .iter()
        .filter(|file| schema::safe_path(worktree, file).is_ok())
        .collect();
    if !task.checks.is_empty() {
        let baseline = Sandbox::export(worktree, files.iter().copied())?;
        gates::contracts(&baseline.root, &task.checks, true, cancel).await?;
    }
    let isolated = Sandbox::export(worktree, task.inputs.iter().chain(&task.files))?;
    let prompt = serde_json::to_string(task)?;
    let summary = call(
        &isolated.root,
        false,
        format!(
            "实现以下任务，只修改 files 中的文件。{prompt}{}",
            feedback(false)
        ),
    )
    .await?;
    let changes = isolated.verify(&task.files)?;
    ensure!(!changes.is_empty(), "没有交付修改");
    // Freeze the exact bytes that go through both the gates and review.
    let frozen = Sandbox::export(&isolated.root, task.files.iter().chain(&task.inputs))?;
    let checkout = Sandbox::export(worktree, files)?;
    for path in &changes {
        copy_file(&frozen.root, &checkout.root, path)?;
    }
    gates::contracts(&checkout.root, &task.checks, false, cancel).await?;
    gates::test(&checkout.root, runner, cancel).await?;
    let review = Sandbox::export(&frozen.root, task.files.iter().chain(&task.inputs))?;
    let verdict = call(
        &review.root,
        true,
        format!(
            "复核任务与修改，只有通过才以 [OK] 开头。\n{prompt}\n{summary}{}",
            feedback(true)
        ),
    )
    .await?;
    ensure!(
        verdict.trim_start().starts_with("[OK]"),
        "复核未通过 {verdict}"
    );
    ensure!(!cancel.is_cancelled(), "计划已停止");
    frozen.verify(&[])?;
    for path in &changes {
        copy_file(&frozen.root, worktree, path)?;
    }
    commit(&git, &changes, &task.title).await
}

async fn commit(git: &GitRepo, changes: &[String], title: &str) -> Result<String> {
    let mut args = vec!["add", "--"];
    args.extend(changes.iter().map(String::as_str));
    git.command(&args).await?;
    git.command(&[
        "-c",
        "user.name=Roundtable",
        "-c",
        "user.email=roundtable@localhost",
        "commit",
        "-m",
        title,
    ])
    .await?;
    git.snapshot_head().await
}
