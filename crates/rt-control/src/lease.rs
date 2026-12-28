// CLI, desktop and MCP processes may share one data directory. The kernel
// releases the file lock even on a crash. Only a locked room has a live owner.
use anyhow::{Context, Result, ensure};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::time::sleep;

pub(crate) struct Lease {
    _lock: File,
    cancel: PathBuf,
}

impl Lease {
    pub fn acquire(dir: &Path, id: &str) -> Result<Self> {
        fs::create_dir_all(dir)?;
        ensure!(
            !dir.symlink_metadata()?.is_symlink(),
            "房间目录不能是符号链接"
        );
        let lock = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(dir.join(".lock"))?;
        lock.try_lock().context("该房间已有运行中的任务")?;
        let temp = tempfile::NamedTempFile::new_in(dir)?;
        fs::write(temp.path(), id)?;
        temp.persist(dir.join(".owner"))?;
        Ok(Self {
            _lock: lock,
            cancel: dir.join(format!("{id}.cancel")),
        })
    }

    pub fn owner(dir: &Path) -> Option<String> {
        let lock = File::open(dir.join(".lock")).ok()?;
        if !matches!(lock.try_lock(), Err(fs::TryLockError::WouldBlock)) {
            return None;
        }
        let id = fs::read_to_string(dir.join(".owner")).ok()?;
        Some(uuid::Uuid::parse_str(&id).ok()?.to_string())
    }

    pub async fn cancelled(&self) {
        while !self.cancel.exists() {
            sleep(Duration::from_millis(200)).await
        }
    }

    pub async fn request_cancel(dir: &Path) -> Result<String> {
        let id = Self::owner(dir).context("没有运行中的任务")?;
        let path = dir.join(format!("{id}.cancel"));
        File::create_new(&path).or_else(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                File::open(&path)
            } else {
                Err(e)
            }
        })?;
        for _ in 0..100 {
            if Self::owner(dir).as_ref() != Some(&id) {
                return Ok(id);
            }
            sleep(Duration::from_millis(50)).await;
        }
        anyhow::bail!("等待取消超时")
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.cancel);
    }
}
