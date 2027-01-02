use crate::{Context, Result, bail, ensure, process};
use std::{
    collections::HashSet,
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
        let output = self.output(args, "").await?;
        ensure!(output.status.success(), "git: {}", String::from_utf8_lossy(&output.stderr));
        Ok(String::from_utf8(output.stdout)?.trim_end_matches('\n').to_owned())
    }
    async fn output(&self, args: &[&str], input: &str) -> Result<std::process::Output> {
        let _guard = self.lock.lock().await;
        let args = args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        process::run("git", &args, &self.root, input, Duration::from_secs(90), &Default::default()).await
    }
    /// Which of these paths the ignore rules of this worktree cover. Folders end with `/`, and the
    /// paths do not have to exist. A folder is left out when a rule such as `dist/*` covers only
    /// what is in it, because another rule may exclude some of that again.
    pub async fn ignored(&self, paths: &[String]) -> Result<HashSet<String>> {
        if paths.is_empty() {
            return Ok(HashSet::new());
        }
        // The prefix keeps a leading colon from being read as pathspec magic.
        let input: String = paths.iter().map(|path| format!("./{path}\0")).collect();
        let output = self.output(&["check-ignore", "--verbose", "--stdin", "-z"], &input).await?;
        match output.status.code() {
            Some(0) => {}
            Some(1) => return Ok(HashSet::new()),
            _ => bail!("git: {}", String::from_utf8_lossy(&output.stderr)),
        }
        // Each match is a source, a line number, a pattern and the path.
        let text = String::from_utf8(output.stdout)?;
        let fields: Vec<_> = text.split_terminator('\0').collect();
        let mut ignored = HashSet::new();
        for entry in fields.chunks(4) {
            let [_, _, pattern, path] = entry else { bail!("git: 无法读取忽略规则") };
            let partial = path.ends_with('/') && pattern.ends_with('*');
            if !pattern.starts_with('!') && !partial {
                ignored.insert(path.strip_prefix("./").context("git: 无法读取忽略规则")?.to_owned());
            }
        }
        Ok(ignored)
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
