//! Only the engine writes to the delivery worktree. A member may still reach it, so its state is
//! verified around every call and every commit.
use crate::{
    failure::{Failure, Kind},
    runner::Repair,
    sandbox::copy_file,
    steps::{Delivery, Work},
};
use rt_infra::{Context, Result, ensure, git::GitRepo};
use std::collections::BTreeSet;

/// Somebody else changed the worktree. The engine repairs that itself, so clients never see it.
#[derive(Debug, thiserror::Error)]
#[error("工作树已变化")]
pub struct Tampered {
    pub files: Vec<String>,
}

/// What the worktree should hold.
#[derive(Clone)]
pub struct Expected {
    pub branch: String,
    pub commit: String,
}

/// Changed and untracked files. Ignored ones do not count.
pub async fn dirty(git: &GitRepo) -> Result<Vec<String>> {
    // Without quoting or renames, each entry is a two-letter state, a space and one path.
    let status = git.command(&["status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"]).await?;
    Ok(status.split_terminator('\0').filter_map(|entry| entry.get(3..)).map(String::from).collect())
}

pub async fn clean(git: &GitRepo, expected: &Expected) -> Result<()> {
    let files = dirty(git).await?;
    let in_place = git.snapshot_head().await? == expected.commit
        && git.command(&["branch", "--show-current"]).await? == expected.branch;
    ensure!(files.is_empty() && in_place, Tampered { files });
    Ok(())
}

impl Work<'_> {
    pub(crate) async fn untouched(&self) -> Result<()> {
        clean(&self.git, &self.expected).await
    }

    /// Writes the frozen files to the worktree and commits exactly these.
    pub(crate) async fn publish(&self, repair: &Repair, delivery: &Delivery) -> Result<String> {
        ensure!(!self.cancel.is_cancelled(), "计划已停止");
        self.untouched().await?;
        let frozen = repair.frozen.as_ref().context("缺少固定稿")?;
        frozen.verify(&[])?;
        for path in &delivery.changes {
            copy_file(&frozen.root, self.worktree, path)?;
        }
        let mut args = vec!["--literal-pathspecs", "add", "--"];
        args.extend(delivery.changes.iter().map(String::as_str));
        self.git.command(&args).await?;
        let staged =
            self.git.command(&["diff", "--cached", "--name-only", "-z", "--no-renames", "HEAD"]).await?;
        let staged: BTreeSet<_> = staged.split_terminator('\0').map(String::from).collect();
        if staged.is_empty() {
            // Git sees no difference, for example when only permissions or line endings changed.
            return Err(Failure(Kind::Implementation, "没有交付修改".into()).into());
        }
        let found: BTreeSet<_> = dirty(&self.git).await?.into_iter().collect();
        ensure!(
            staged == found && staged.iter().all(|path| delivery.changes.contains(path)),
            Tampered { files: found.into_iter().collect() }
        );
        let tree = self.git.command(&["write-tree"]).await?;
        // The comparison with the draft comes last, when the index no longer changes.
        for path in &delivery.changes {
            let read = |root: &std::path::Path| std::fs::read(root.join(path)).ok();
            let files = vec![path.clone()];
            ensure!(read(&frozen.root) == read(self.worktree), Tampered { files });
        }
        let user = ["-c", "user.name=Roundtable", "-c", "user.email=roundtable@localhost"];
        self.git.command(&[&user[..], &["commit", "-m", &self.task.title]].concat()).await?;
        self.committed(&tree).await
    }

    /// Hooks of the project can change a commit while it is made. Then it is not what was reviewed.
    async fn committed(&self, tree: &str) -> Result<String> {
        let commit = self.git.snapshot_head().await?;
        let parents = self.git.command(&["rev-list", "--parents", "-n", "1", &commit]).await?;
        let follows = parents.split(' ').skip(1).eq([self.expected.commit.as_str()]);
        let reviewed = follows && self.git.command(&["rev-parse", "HEAD^{tree}"]).await? == tree;
        let made = Expected { commit: commit.clone(), ..self.expected.clone() };
        if reviewed && clean(&self.git, &made).await.is_ok() {
            return Ok(commit);
        }
        if follows {
            // Takes back only the commit made just now, and only while the branch still points to it.
            let reference = format!("refs/heads/{}", self.expected.branch);
            self.git.command(&["update-ref", &reference, &self.expected.commit, &commit]).await?;
        }
        Err(Failure(Kind::Environment, "提交内容与固定稿不符".into()).into())
    }
}
