//! Opens the worktree of a plan. The branch is the record, so a lost worktree can be rebuilt.
use crate::{AppService, plans::Plan};
use anyhow::{Context, Result, bail, ensure};
use rt_infra::git::GitRepo;
use std::path::{Path, PathBuf};

impl AppService {
    pub(crate) async fn open_worktree(&self, plan: &Plan) -> Result<(GitRepo, PathBuf)> {
        let branch = plan.branch.as_ref().context("没有分支")?;
        let git = GitRepo::new(&plan.repo);
        let path = std::env::temp_dir().join(branch.name.replace('/', "-"));
        if !path.exists() {
            forget(&git, &path).await?;
            let reference = format!("refs/heads/{}", branch.name);
            if let Ok(commit) = git.command(&["rev-parse", "--verify", &reference]).await {
                ensure!(commit == branch.commit, "交付分支已变化");
                let target = path.to_str().context("工作树路径无效")?;
                git.command(&["worktree", "add", target, &branch.name]).await?;
            } else {
                ensure!(branch.commit == plan.base, "交付分支不存在");
                git.create_worktree(&path, &branch.name, &plan.base).await?;
            }
        }
        let checkout = GitRepo::new(&path);
        ensure!(
            checkout.snapshot_head().await? == branch.commit
                && checkout.command(&["branch", "--show-current"]).await? == branch.name,
            "工作树已变化"
        );
        if !checkout.command(&["status", "--porcelain"]).await?.is_empty() {
            self.undo_copy(plan, &checkout, &path).await?;
        }
        Ok((git, path))
    }

    /// A crash between copying a reviewed draft and committing it leaves the files behind. They are
    /// removed only when they are exactly that draft, which is still in its checkpoint.
    async fn undo_copy(&self, plan: &Plan, checkout: &GitRepo, path: &Path) -> Result<()> {
        // Without quoting or renames, each entry is a two-letter state, a space and one path.
        let status = checkout
            .command(&["status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"])
            .await?;
        let dirty: Vec<String> =
            status.split_terminator('\0').filter_map(|entry| entry.get(3..)).map(String::from).collect();
        for task in &plan.spec.tasks {
            let store = self.task_store(plan, &task.id, 0)?;
            let Some(saved) = store.load()? else { continue };
            let paths: Vec<_> = task.files.iter().chain(&task.inputs).cloned().collect();
            if !store.left_behind(&saved, path, &paths, &dirty)? {
                continue;
            }
            checkout.command(&["reset", "--hard", "HEAD"]).await?;
            let mut args = vec!["--literal-pathspecs", "clean", "-f", "--"];
            args.extend(dirty.iter().map(String::as_str));
            checkout.command(&args).await?;
            ensure!(checkout.command(&["status", "--porcelain"]).await?.is_empty(), "工作树已变化");
            return Ok(());
        }
        bail!("工作树有来源不明的修改，请检查后再继续")
    }
}

/// Git refuses to add a worktree whose folder is gone but still registered, for example after the
/// system cleaned its temporary files. Only the entry of this plan is removed.
async fn forget(git: &GitRepo, path: &Path) -> Result<()> {
    let list = git.command(&["worktree", "list", "--porcelain"]).await?;
    // The folder name holds a random id. Git may list the path with its links resolved.
    let stale = list
        .lines()
        .filter_map(|line| line.strip_prefix("worktree "))
        .find(|entry| Path::new(entry).file_name() == path.file_name());
    if let Some(entry) = stale {
        git.command(&["worktree", "remove", "--force", entry]).await?;
    }
    Ok(())
}
