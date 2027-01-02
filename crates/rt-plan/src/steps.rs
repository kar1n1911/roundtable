//! The steps of one attempt. A frozen draft can enter at the gate, without its author.
use crate::{
    checkpoint::{Saved, TaskCheckpoint, unchanged},
    failure::{Failure, Kind, verdict},
    gates,
    runner::{Repair, TaskRetryContext},
    sandbox::{Sandbox, copy_file},
    schema,
};
use rt_infra::{Context, Result, ensure, git::GitRepo};
use rt_protocol::PlanTaskSpec;
use rt_providers::quota::QuotaExhausted;
use std::{future::Future, path::Path};
use tokio_util::sync::CancellationToken;

pub(crate) struct Work<'a> {
    worktree: &'a Path,
    git: GitRepo,
    task: &'a PlanTaskSpec,
    runner: &'a str,
    cancel: &'a CancellationToken,
    retry: Option<&'a TaskRetryContext>,
    prompt: String,
    tracked: Vec<String>,
}
pub(crate) struct Delivery {
    changes: Vec<String>,
    summary: String,
    saved: bool,
}

impl<'a> Work<'a> {
    pub async fn new(
        worktree: &'a Path,
        task: &'a PlanTaskSpec,
        runner: &'a str,
        cancel: &'a CancellationToken,
        retry: Option<&'a TaskRetryContext>,
    ) -> Result<Self> {
        let git = GitRepo::new(worktree);
        let mut tracked = git.list_tracked_files().await?;
        tracked.retain(|file| schema::safe_path(worktree, file).is_ok());
        Ok(Self {
            worktree,
            git,
            task,
            runner,
            cancel,
            retry,
            prompt: serde_json::to_string(task)?,
            tracked,
        })
    }
    fn paths(&self) -> impl Iterator<Item = &'a String> {
        self.task.inputs.iter().chain(&self.task.files)
    }
    fn feedback(&self, review: bool) -> String {
        self.retry.map(|context| context.feedback(review)).unwrap_or_default()
    }
    async fn still_fits(&self, saved: &Saved) -> bool {
        let paths: Vec<_> = self.paths().map(String::as_str).collect();
        unchanged(&self.git, &saved.stamp.commit, &paths).await
    }

    /// Takes over a draft that only lacks its review. `None` means it has to be written again.
    pub async fn reuse(&self, repair: &mut Repair, saved: &Saved) -> Result<Option<Delivery>> {
        let (Some(store), TaskCheckpoint::Frozen { summary, digest }) = (&repair.store, &saved.work) else {
            return Ok(None);
        };
        let problem = if !self.still_fits(saved).await {
            "相关文件已变化"
        } else {
            let restored = (|| {
                let isolated = Sandbox::export(self.worktree, self.paths())?;
                store.restore(saved, &isolated.root)?;
                let changes = isolated.verify(&self.task.files)?;
                Ok::<_, rt_infra::Error>((Sandbox::export(&isolated.root, self.paths())?, changes))
            })();
            match restored {
                Ok((frozen, changes)) if frozen.digest() == *digest && !changes.is_empty() => {
                    repair.digest.clone_from(digest);
                    repair.frozen = Some(frozen);
                    let summary = summary.clone();
                    return Ok(Some(Delivery { changes, summary, saved: true }));
                }
                _ => "内容与摘要不符",
            }
        };
        store.clear()?;
        repair.remarks.push(format!("固定稿{problem}，已丢弃并重新实现"));
        Ok(None)
    }

    pub async fn implement<Call, Reply>(
        &self,
        repair: &mut Repair,
        partial: Option<&Saved>,
        call: &Call,
    ) -> Result<Delivery>
    where
        Call: Fn(&Path, bool, String) -> Reply,
        Reply: Future<Output = Result<String>>,
    {
        if !self.task.checks.is_empty() {
            let baseline = Sandbox::export(self.worktree, &self.tracked)?;
            gates::check(&baseline.root, &self.task.checks, true, self.cancel, &repair.configs).await?;
        }
        let isolated = Sandbox::export(self.worktree, self.paths())?;
        let mut notice = "";
        // Export first so verify compares against Git, including prior deletions.
        if let Some(last) = repair.frozen.take() {
            last.verify(&[])?;
            for path in &self.task.files {
                copy_file(&last.root, &isolated.root, path)?;
            }
        } else if let (Some(saved), Some(store)) = (partial, &repair.store) {
            if self.still_fits(saved).await {
                store.restore(saved, &isolated.root)?;
                notice = "\n上次因额度中断，文件中的修改可能不完整，请先核对再继续。";
            } else {
                store.clear()?;
                repair.remarks.push("相关文件已变化，上次的部分修改已丢弃".into());
            }
        }
        let prompt = format!(
            "实现以下任务，只修改 files 中的文件。{}{}{notice}",
            self.prompt,
            self.feedback(false)
        );
        let summary = match call(&isolated.root, false, prompt).await {
            Ok(summary) => summary,
            Err(error) => {
                if error.is::<QuotaExhausted>() {
                    self.keep_partial(repair, &isolated);
                }
                return Err(error);
            }
        };
        let changes = isolated.verify(&self.task.files)?;
        if changes.is_empty() {
            return Err(Failure(Kind::Implementation, "没有交付修改".into()).into());
        }
        // Freeze the exact bytes that go through both the gates and review.
        let frozen = Sandbox::export(&isolated.root, self.paths())?;
        repair.digest = frozen.digest();
        repair.frozen = Some(frozen);
        Ok(Delivery { changes, summary, saved: false })
    }

    /// Changes outside `files` discard everything, because the rest cannot be trusted either.
    fn keep_partial(&self, repair: &mut Repair, isolated: &Sandbox) {
        let Some(store) = &repair.store else { return };
        let result = match isolated.verify(&self.task.files) {
            Ok(changes) if changes.is_empty() => store.clear(),
            Ok(changes) => store.save(&isolated.root, &changes, TaskCheckpoint::Partial),
            Err(error) => store.clear().and(Err(error)),
        };
        if let Err(error) = result {
            repair.remarks.push(format!("中断时的部分修改没有保留：{error}"));
        }
    }

    /// Checks and project tests. Returns the failures that existed before the plan.
    pub async fn gate(&self, repair: &mut Repair, delivery: &Delivery) -> Result<String> {
        let frozen = repair.frozen.as_ref().context("缺少固定稿")?;
        let checkout = Sandbox::export(self.worktree, &self.tracked)?;
        for path in &delivery.changes {
            copy_file(&frozen.root, &checkout.root, path)?;
        }
        gates::check(&checkout.root, &self.task.checks, false, self.cancel, &repair.configs).await?;
        if self.runner == "npm" && gates::has_test(self.worktree)? && !gates::has_test(&checkout.root)? {
            return Err(Failure(Kind::Test, "不得移除已有测试脚本".into()).into());
        }
        match gates::project(&checkout.root, self.runner, self.cancel, &repair.configs).await {
            Ok(()) => Ok(String::new()),
            Err(e)
                if e.downcast_ref::<Failure>().is_some_and(|f| f.0 == Kind::Test)
                    && crate::baseline::no_new_failures(&repair.baseline, &e.to_string()) =>
            {
                Ok(e.to_string())
            }
            Err(e) => Err(e),
        }
    }

    /// Saved before the reviewer is called, so a crash during the review keeps it too.
    pub fn freeze(&self, repair: &mut Repair, delivery: &Delivery) {
        let (Some(store), Some(frozen)) = (&repair.store, &repair.frozen) else { return };
        if delivery.saved {
            return;
        }
        let work = TaskCheckpoint::Frozen {
            summary: delivery.summary.clone(),
            digest: repair.digest.clone(),
        };
        if let Err(error) = store.save(&frozen.root, &delivery.changes, work) {
            repair.remarks.push(format!("固定稿没有保存：{error}"));
        }
    }

    pub async fn review<Call, Reply>(
        &self,
        repair: &mut Repair,
        delivery: &Delivery,
        call: &Call,
    ) -> Result<()>
    where
        Call: Fn(&Path, bool, String) -> Reply,
        Reply: Future<Output = Result<String>>,
    {
        let frozen = repair.frozen.as_ref().context("缺少固定稿")?;
        let review = Sandbox::export(&frozen.root, self.paths())?;
        let prompt = format!(
            "复核任务与修改，满足验收以 [OK] 开头，非阻塞建议用 [OK_WITH_NOTES]，必须修改用 [DISPUTE]。\n{}\n{}{}",
            self.prompt,
            delivery.summary,
            self.feedback(true)
        );
        let answer = call(&review.root, true, prompt).await?;
        match verdict(&answer) {
            Some(("[DISPUTE]", _)) => {
                Err(Failure(Kind::Review, format!("复核未通过 {answer}")).into())
            }
            Some((_, notes)) => {
                repair.notes = notes.into();
                Ok(())
            }
            None => Err(Failure(Kind::Format, "复核格式无效".into()).into()),
        }
    }

    pub async fn publish(&self, repair: &Repair, delivery: &Delivery) -> Result<String> {
        ensure!(!self.cancel.is_cancelled(), "计划已停止");
        let frozen = repair.frozen.as_ref().context("缺少固定稿")?;
        frozen.verify(&[])?;
        for path in &delivery.changes {
            copy_file(&frozen.root, self.worktree, path)?;
        }
        let mut args = vec!["add", "--"];
        args.extend(delivery.changes.iter().map(String::as_str));
        self.git.command(&args).await?;
        self.git
            .command(&[
                "-c",
                "user.name=Roundtable",
                "-c",
                "user.email=roundtable@localhost",
                "commit",
                "-m",
                &self.task.title,
            ])
            .await?;
        self.git.snapshot_head().await
    }
}
