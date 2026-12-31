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
    lock: File,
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
        // A concurrent owner probe holds a shared lock only until it sees
        // the room is idle. Give that reader a chance to release it.
        for attempt in 0..=3 {
            match lock.try_lock() {
                Ok(()) => break,
                Err(fs::TryLockError::WouldBlock) if attempt < 3 => {
                    std::thread::sleep(Duration::from_micros(250));
                }
                Err(error) => return Err(error).context("该房间已有运行中的任务"),
            }
        }
        let temp = tempfile::NamedTempFile::new_in(dir)?;
        fs::write(temp.path(), id)?;
        temp.persist(dir.join(".owner"))?;
        Ok(Self {
            lock,
            cancel: dir.join(format!("{id}.cancel")),
        })
    }

    pub fn owner(dir: &Path) -> Option<String> {
        let lock = File::open(dir.join(".lock")).ok()?;
        // Two readers must never mistake each other for an active writer.
        match lock.try_lock_shared() {
            Ok(()) => {
                let _ = lock.unlock();
                return None;
            }
            Err(fs::TryLockError::WouldBlock) => {}
            Err(_) => return None,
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
        // A concurrent fork may briefly retain the descriptor until exec. Release
        // explicitly before waiters are told they may start the next generation.
        let _ = self.lock.unlock();
    }
}

#[cfg(all(test, unix))]
#[test]
fn completion_unlocks_even_if_another_descriptor_survives() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let first = Lease::acquire(dir.path(), &uuid::Uuid::new_v4().to_string())?;
    let _inherited = first.lock.try_clone()?;
    assert!(Lease::acquire(dir.path(), "concurrent").is_err());
    drop(first);
    let _next = Lease::acquire(dir.path(), &uuid::Uuid::new_v4().to_string())?;
    Ok(())
}

#[test]
fn simultaneous_readers_do_not_resurrect_a_finished_run() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let id = uuid::Uuid::new_v4().to_string();
    let lease = Lease::acquire(dir.path(), &id)?;
    assert_eq!(Lease::owner(dir.path()), Some(id));
    drop(lease);
    let probe = File::open(dir.path().join(".lock"))?;
    probe.try_lock_shared()?;
    assert_eq!(Lease::owner(dir.path()), None);
    Ok(())
}
