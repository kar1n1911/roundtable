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

use crate::failure::{Failure, Kind, verdict};
#[derive(Default)]
pub struct Repair {
    frozen: Option<Sandbox>,
    pub configs: rt_providers::config::Configs,
    pub notes: String,
    pub digest: String,
    pub baseline: String,
}
impl Repair {
    pub fn new(configs: rt_providers::config::Configs) -> Self {
        Self {
            configs,
            ..Default::default()
        }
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
    let feedback = |review| retry.map(|c| c.feedback(review)).unwrap_or_default();
    let git = GitRepo::new(worktree);
    let tracked = git.list_tracked_files().await?;
    let files: Vec<_> = tracked
        .iter()
        .filter(|file| schema::safe_path(worktree, file).is_ok())
        .collect();
    if !task.checks.is_empty() {
        let baseline = Sandbox::export(worktree, files.iter().copied())?;
        gates::check(&baseline.root, &task.checks, true, cancel, &repair.configs).await?;
    }
    let isolated = Sandbox::export(worktree, task.inputs.iter().chain(&task.files))?;
    // Export first so verify compares against Git, including prior deletions.
    if let Some(last) = repair.frozen.take() {
        last.verify(&[])?;
        for path in &task.files {
            copy_file(&last.root, &isolated.root, path)?;
        }
    }
    let prompt = serde_json::to_string(task)?;
    let summary = call(
        &isolated.root,
        false,
        format!("实现以下任务，只修改 files 中的文件。{prompt}{}", feedback(false)),
    )
    .await?;
    let changes = isolated.verify(&task.files)?;
    if changes.is_empty() {
        return Err(Failure(Kind::Implementation, "没有交付修改".into()).into());
    }
    // Freeze the exact bytes that go through both the gates and review.
    let frozen = repair.frozen.insert(Sandbox::export(
        &isolated.root,
        task.files.iter().chain(&task.inputs),
    )?);
    repair.digest = frozen.digest();
    let checkout = Sandbox::export(worktree, files)?;
    for path in &changes {
        copy_file(&frozen.root, &checkout.root, path)?;
    }
    gates::check(&checkout.root, &task.checks, false, cancel, &repair.configs).await?;
    if runner == "npm" && gates::has_test(worktree)? && !gates::has_test(&checkout.root)? {
        return Err(Failure(Kind::Test, "不得移除已有测试脚本".into()).into());
    }
    let remaining = match gates::project(&checkout.root, runner, cancel, &repair.configs).await {
        Ok(()) => String::new(),
        Err(e)
            if e.downcast_ref::<Failure>().is_some_and(|f| f.0 == Kind::Test)
                && crate::baseline::no_new_failures(&repair.baseline, &e.to_string()) =>
        {
            e.to_string()
        }
        Err(e) => return Err(e),
    };
    let review = Sandbox::export(&frozen.root, task.files.iter().chain(&task.inputs))?;
    let answer = call(
        &review.root,
        true,
        format!(
            "复核任务与修改，满足验收以 [OK] 开头，非阻塞建议用 [OK_WITH_NOTES]，必须修改用 [DISPUTE]。\n{prompt}\n{summary}{}",
            feedback(true)
        ),
    )
    .await?;
    match verdict(&answer) {
        Some(("[DISPUTE]", _)) => {
            return Err(Failure(Kind::Review, format!("复核未通过 {answer}")).into());
        }
        Some((_, notes)) => repair.notes = notes.into(),
        None => return Err(Failure(Kind::Format, "复核格式无效".into()).into()),
    }
    ensure!(!cancel.is_cancelled(), "计划已停止");
    frozen.verify(&[])?;
    for path in &changes {
        copy_file(&frozen.root, worktree, path)?;
    }
    repair.baseline = remaining;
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
