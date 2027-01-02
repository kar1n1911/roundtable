//! Opens the delivery worktree of a plan. The branch is the record. Files nobody can explain are set
//! aside with their worktree, never deleted and never delivered.
use crate::{
    AppService,
    plans::Plan,
    worktree_paths::{Places, exists},
};
use anyhow::{Context, Result, bail, ensure};
use rt_infra::git::GitRepo;
use rt_plan::delivery_guard::{self, Expected, dirty};
use std::path::{Path, PathBuf};

const LISTED_FILES: usize = 20;
const MAX_HEALS: u32 = 3;
const LOST: &str = "无法保留原工作树";

/// One worktree as git has it registered.
struct Entry {
    path: PathBuf,
    /// Empty when the worktree is detached.
    branch: String,
}
impl Entry {
    async fn list(git: &GitRepo) -> Result<Vec<Self>> {
        let list = git.command(&["worktree", "list", "--porcelain"]).await?;
        let entry = |block: &str| {
            let field = |name: &str| block.lines().find_map(|line| line.strip_prefix(name));
            let path = field("worktree ")?.into();
            Some(Self { path, branch: field("branch refs/heads/").unwrap_or_default().into() })
        };
        Ok(list.split("\n\n").filter_map(entry).collect())
    }
    fn is_named(&self, name: &str) -> bool {
        self.path.file_name().is_some_and(|file| file == name)
    }
    fn text(&self) -> Result<&str> {
        self.path.to_str().context(LOST)
    }
}

struct Delivery<'a> {
    git: GitRepo,
    places: Places,
    expected: &'a Expected,
}
impl Delivery<'_> {
    /// A detached one is left from an interruption. A user may have any other branch in a folder of
    /// the same name.
    fn owns(&self, entry: &Entry) -> bool {
        let ours = entry.branch.is_empty() || entry.branch == self.expected.branch;
        entry.is_named(&self.places.name()) && (ours || entry.path == self.places.delivery())
    }
    /// Ends a registration. Returns what is worth telling the user.
    async fn release(&self, entry: &Entry) -> Result<Option<String>> {
        if !exists(&entry.path)? {
            // Only this exact entry. The folder is gone, so nothing can be lost.
            self.git.command(&["worktree", "remove", "--force", entry.text()?]).await?;
            return Ok(None);
        }
        if !exists(&entry.path.join(".git"))? {
            // The system cleans temporary folders file by file. Git refuses what is left of one.
            std::fs::rename(&entry.path, self.places.aside(&[])?).context(LOST)?;
            self.git.command(&["worktree", "remove", "--force", entry.text()?]).await?;
            return Ok(Some("已另存不完整的原工作树".into()));
        }
        let checkout = GitRepo::new(&entry.path);
        let files = dirty(&checkout).await.context(LOST)?;
        let ignored = checkout.command(&["status", "--porcelain", "--ignored"]).await?;
        if ignored.is_empty()
            && checkout.snapshot_head().await? == self.expected.commit
            && self.git.command(&["worktree", "remove", entry.text()?]).await.is_ok()
        {
            return Ok(None);
        }
        // Detaching changes no file, and it frees the branch for a new worktree.
        checkout.command(&["checkout", "--detach"]).await.context(LOST)?;
        let taken = Entry::list(&self.git).await?.into_iter().map(|entry| entry.path).collect::<Vec<_>>();
        let aside = self.places.aside(&taken)?;
        let target = aside.to_str().context(LOST)?;
        let moved = self.git.command(&["worktree", "move", entry.text()?, target]).await.is_ok();
        // Git cannot move worktrees between disks. A former place can stay as it is.
        ensure!(moved || entry.path != self.places.delivery(), LOST);
        let name = aside.file_name().unwrap_or_default().to_string_lossy();
        let place = if moved { format!("worktrees/{name}") } else { "原位置".into() };
        Ok(Some(kept(&files, &place)))
    }
}
fn kept(files: &[String], place: &str) -> String {
    let more = if files.len() > LISTED_FILES { " 等" } else { "" };
    let names = files[..files.len().min(LISTED_FILES)].join("、");
    format!("已保留 {} 个未确认文件到 {place}：{names}{more}", files.len())
}

impl AppService {
    /// Returns the clean worktree of the plan. Every step can be repeated after an interruption.
    pub(crate) async fn ready(&self, plan: &mut Plan) -> Result<PathBuf> {
        let expected = plan.expected()?;
        let places = Places::new(&self.data_dir, &expected.branch)?;
        let git = GitRepo::new(&plan.repo);
        let home = places.delivery();
        let target = home.to_str().context("工作树路径无效")?;
        let reference = format!("refs/heads/{}", expected.branch);
        let tip = git.command(&["rev-parse", "--verify", &reference]).await;
        match &tip {
            Ok(commit) => ensure!(*commit == expected.commit, "交付分支已变化"),
            Err(_) => ensure!(expected.commit == plan.base, "交付分支不存在"),
        }
        let entries = Entry::list(&git).await?;
        let other = |entry: &Entry| entry.branch == expected.branch && !entry.is_named(&places.name());
        ensure!(!entries.iter().any(other), "交付分支正被其他工作树使用");
        let delivery = Delivery { git, places, expected: &expected };
        let mut found = false;
        for entry in entries.iter().filter(|entry| delivery.owns(entry)) {
            if entry.branch == expected.branch && exists(&entry.path.join(".git"))? {
                let checkout = GitRepo::new(&entry.path);
                self.undo_copy(plan, &checkout, &entry.path).await?;
                if entry.path == home && delivery_guard::clean(&checkout, &expected).await.is_ok() {
                    found = true;
                    continue;
                }
            }
            plan.automation.log.extend(delivery.release(entry).await?);
        }
        if found {
            return Ok(home);
        }
        if exists(&home)? {
            // Git does not know this folder, so it cannot move it.
            std::fs::rename(&home, delivery.places.aside(&[])?).context(LOST)?;
            plan.automation.log.push("已另存占用交付位置的未知文件夹".into());
        }
        if tip.is_ok() {
            delivery.git.command(&["worktree", "add", target, &expected.branch]).await?;
        } else {
            delivery.git.create_worktree(&home, &expected.branch, &plan.base).await?;
        }
        delivery_guard::clean(&GitRepo::new(&home), &expected).await?;
        Ok(home)
    }

    /// For changes during a run. Somebody who keeps writing there must not keep the plan busy.
    pub(crate) async fn heal(&self, plan: &mut Plan) -> Result<()> {
        plan.automation.heals += 1;
        ensure!(plan.automation.heals <= MAX_HEALS, "交付工作树多次被改动，已停止");
        self.ready(plan).await?;
        self.save_plan(plan)
    }

    /// A crash between copying a reviewed draft and committing it leaves the files behind. They are
    /// removed only when they are exactly that draft, which is still in its checkpoint.
    async fn undo_copy(&self, plan: &Plan, checkout: &GitRepo, path: &Path) -> Result<()> {
        let files = dirty(checkout).await?;
        if files.is_empty() {
            return Ok(());
        }
        for task in &plan.spec.tasks {
            let store = self.task_store(plan, &task.id, 0)?;
            let Some(saved) = store.load()? else { continue };
            let paths = rt_plan::context::named(task);
            if !store.left_behind(&saved, path, &paths, &files).unwrap_or(false) {
                continue;
            }
            checkout.command(&["reset", "--hard", "HEAD"]).await?;
            let mut args = vec!["--literal-pathspecs", "clean", "-f", "--"];
            args.extend(files.iter().map(String::as_str));
            checkout.command(&args).await?;
            return Ok(());
        }
        Ok(())
    }
}

/// Ends the worktree of a branch that is finished or replaced. The branch itself stays.
pub(crate) async fn retire(repo: &str, data_dir: &Path, branch: &str) -> Result<()> {
    let places = Places::new(data_dir, branch)?;
    let git = GitRepo::new(repo);
    let commit = git.command(&["rev-parse", "--verify", &format!("refs/heads/{branch}")]).await?;
    let expected = Expected { branch: branch.into(), commit };
    let entries = Entry::list(&git).await?;
    let delivery = Delivery { git, places, expected: &expected };
    for entry in entries.iter().filter(|entry| delivery.owns(entry)) {
        delivery.release(entry).await?;
    }
    Ok(())
}

impl Plan {
    pub(crate) fn expected(&self) -> Result<Expected> {
        let Some(branch) = &self.branch else { bail!("没有分支") };
        Ok(Expected { branch: branch.name.clone(), commit: branch.commit.clone() })
    }
}
