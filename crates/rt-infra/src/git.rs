use crate::{Result, ensure, process};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::sync::Mutex;
#[derive(Clone)]
pub struct GitRepo {
    root: PathBuf,
    lock: Arc<Mutex<()>>,
}
impl GitRepo {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        use std::{
            collections::HashMap,
            sync::{LazyLock, Weak},
        };
        type Locks = HashMap<PathBuf, Weak<Mutex<()>>>;
        static LOCKS: LazyLock<parking_lot::Mutex<Locks>> = LazyLock::new(Default::default);
        let root = path.into();
        let key = root.canonicalize().unwrap_or_else(|_| root.clone());
        let mut locks = LOCKS.lock();
        locks.retain(|_, entry| entry.strong_count() > 0);
        let lock = locks.get(&key).and_then(Weak::upgrade).unwrap_or_default();
        locks.insert(key, Arc::downgrade(&lock));
        Self { root, lock }
    }
    pub async fn command(&self, args: &[&str]) -> Result<String> {
        let _guard = self.lock.lock().await;
        let arguments = args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        let output =
            process::run("git", &arguments, &self.root, "", Duration::from_secs(90), &Default::default())
                .await?;
        ensure!(output.status.success(), "git: {}", String::from_utf8_lossy(&output.stderr));
        Ok(String::from_utf8(output.stdout)?.trim_end_matches('\n').to_owned())
    }
    pub async fn snapshot_head(&self) -> Result<String> {
        self.command(&["rev-parse", "HEAD"]).await
    }
    pub async fn list_tracked_files(&self) -> Result<Vec<String>> {
        Ok(self.command(&["ls-files", "-z"]).await?.split_terminator('\0').map(String::from).collect())
    }
    pub async fn create_worktree(&self, path: &Path, branch: &str, base: &str) -> Result<()> {
        ensure!(!base.starts_with('-') && path.is_absolute(), "无效工作树");
        self.command(&["worktree", "add", "-b", branch, path.to_str().unwrap_or_default(), base]).await?;
        Ok(())
    }
    pub async fn remove_worktree(&self, path: &Path) -> Result<()> {
        ensure!(path.is_absolute(), "无效工作树");
        self.command(&["worktree", "remove", path.to_str().unwrap_or_default()]).await?;
        Ok(())
    }
    pub async fn unified_diff(&self, base: &str, head: &str) -> Result<String> {
        ensure!(!base.starts_with('-') && !head.starts_with('-'), "无效版本");
        let patch = self.command(&["diff", "--no-ext-diff", base, head, "--"]).await?;
        Ok(if patch.is_empty() { patch } else { format!("{patch}\n") })
    }
    pub async fn fast_forward_branch(&self, branch: &str) -> Result<()> {
        ensure!(!branch.starts_with('-'), "无效分支");
        self.command(&["merge", "--ff-only", branch]).await?;
        Ok(())
    }
}
