//! Private files that let interrupted work continue. They can hold source code and unpublished
//! answers, so nothing here belongs in a snapshot or a log.
use super::valid_name;
use crate::{Context, Result, ensure};
use rt_protocol::{QuotaWait, WaitKind};
use std::{
    collections::HashSet,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

/// For all files of one checkpoint together.
pub const CHECKPOINT_LIMIT: u64 = 64 * 1024 * 1024;
const ORPHAN_AGE: Duration = Duration::from_secs(7 * 24 * 3600);

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct CheckpointId {
    pub kind: WaitKind,
    pub room: String,
    pub target: String,
}
impl From<&QuotaWait> for CheckpointId {
    fn from(wait: &QuotaWait) -> Self {
        Self {
            kind: wait.kind,
            room: wait.room.clone(),
            target: wait.target.clone(),
        }
    }
}

pub struct Checkpoints {
    root: PathBuf,
    limit: u64,
}

/// `None` when the path is missing. Links are refused, so a planted one cannot redirect a write.
fn plain(path: &Path) -> Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(data) => {
            ensure!(!data.is_symlink(), "断点目录包含链接");
            Ok(Some(data))
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}
fn private_dir(path: &Path) -> Result<()> {
    match plain(path)? {
        Some(data) => ensure!(data.is_dir(), "断点路径不是目录"),
        None => {
            let mut builder = fs::DirBuilder::new();
            #[cfg(unix)]
            std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
            if let Err(error) = builder.create(path) {
                ensure!(error.kind() == ErrorKind::AlreadyExists, error);
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}
/// Total size and latest change of everything below `dir`.
fn usage(dir: &Path) -> Result<(u64, SystemTime)> {
    let mut size = 0;
    let mut latest = fs::symlink_metadata(dir)?.modified()?;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let data = entry.metadata()?;
        let (bytes, changed) = if data.is_dir() {
            usage(&entry.path())?
        } else {
            (data.len(), data.modified()?)
        };
        size += bytes;
        latest = latest.max(changed);
    }
    Ok((size, latest))
}
fn child_dirs(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut found = vec![];
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            found.push(entry.path());
        }
    }
    Ok(found)
}

impl Checkpoints {
    pub fn open(data_dir: &Path) -> Result<Self> {
        let root = data_dir.join("checkpoints");
        private_dir(&root)?;
        Ok(Self {
            root,
            limit: CHECKPOINT_LIMIT,
        })
    }
    #[cfg(test)]
    pub(super) fn with_limit(self, limit: u64) -> Self {
        Self { limit, ..self }
    }
    fn parts<'a>(id: &'a CheckpointId, file: &'a str) -> Result<Vec<&'a str>> {
        ensure!(
            valid_name(&id.room) && valid_name(&id.target),
            "无效断点标识"
        );
        let mut parts = vec![id.kind.as_str(), &id.room, &id.target];
        for part in file.split('/') {
            let safe = !matches!(part, "" | "." | "..")
                && !part.contains(['\\', ':'])
                && !part.chars().any(char::is_control);
            ensure!(safe, "无效断点文件名");
            parts.push(part);
        }
        Ok(parts)
    }
    fn dir(&self, id: &CheckpointId) -> Result<PathBuf> {
        ensure!(
            valid_name(&id.room) && valid_name(&id.target),
            "无效断点标识"
        );
        let mut path = self.root.clone();
        for part in [id.kind.as_str(), &id.room, &id.target] {
            path.push(part);
            plain(&path)?;
        }
        Ok(path)
    }

    /// Replaces one file. After a crash the old or the new content is there, never a part of it.
    pub fn save(&self, id: &CheckpointId, file: &str, content: &[u8]) -> Result<()> {
        let parts = Self::parts(id, file)?;
        let (name, folders) = parts.split_last().context("无效断点文件名")?;
        let base = self.dir(id)?;
        let mut path = self.root.clone();
        private_dir(&path)?;
        for folder in folders {
            path.push(folder);
            private_dir(&path)?;
        }
        let target = path.join(name);
        let replaced = match plain(&target)? {
            Some(data) => {
                ensure!(data.is_file(), "断点路径不是文件");
                data.len()
            }
            None => 0,
        };
        let total = usage(&base)?.0 - replaced + content.len() as u64;
        ensure!(total <= self.limit, "断点超过 {} MiB", self.limit >> 20);
        // NamedTempFile creates the file with mode 0600 on Unix.
        let mut temporary = tempfile::NamedTempFile::new_in(&path)?;
        temporary.write_all(content)?;
        temporary.as_file().sync_all()?;
        temporary.persist(&target)?;
        // The rename itself is durable only once the directory is synced.
        #[cfg(unix)]
        fs::File::open(&path)?.sync_all()?;
        Ok(())
    }
    pub fn load(&self, id: &CheckpointId, file: &str) -> Result<Option<Vec<u8>>> {
        let mut path = self.root.clone();
        for part in Self::parts(id, file)? {
            path.push(part);
            if plain(&path)?.is_none() {
                return Ok(None);
            }
        }
        Ok(Some(fs::read(path)?))
    }
    pub fn remove(&self, id: &CheckpointId) -> Result<()> {
        let path = self.dir(id)?;
        if plain(&path)?.is_some() {
            fs::remove_dir_all(path)?;
        }
        Ok(())
    }
    /// Deletes one folder of a checkpoint, such as the files of a task.
    pub fn remove_part(&self, id: &CheckpointId, folder: &str) -> Result<()> {
        let mut path = self.root.clone();
        for part in Self::parts(id, folder)? {
            path.push(part);
            if plain(&path)?.is_none() {
                return Ok(());
            }
        }
        Ok(fs::remove_dir_all(path)?)
    }
    /// Deletes the checkpoints of a room that newer work replaced.
    pub fn clear(&self, kind: WaitKind, room: &str, keep: Option<&str>) -> Result<()> {
        ensure!(valid_name(room), "无效断点标识");
        let mut path = self.root.clone();
        for part in [kind.as_str(), room] {
            path.push(part);
            if plain(&path)?.is_none() {
                return Ok(());
            }
        }
        for target in child_dirs(&path)? {
            if target.file_name().and_then(|name| name.to_str()) != keep {
                fs::remove_dir_all(target)?;
            }
        }
        Ok(())
    }
    /// Deletes checkpoints that nothing waits for and nobody touched for seven days.
    pub fn sweep(&self, waits: &[QuotaWait], now: SystemTime) -> Result<usize> {
        let keep: HashSet<PathBuf> = waits
            .iter()
            .map(|wait| {
                let id = CheckpointId::from(wait);
                self.root.join(id.kind.as_str()).join(id.room).join(id.target)
            })
            .collect();
        let mut count = 0;
        for kind in child_dirs(&self.root)? {
            for room in child_dirs(&kind)? {
                for target in child_dirs(&room)? {
                    let age = now.duration_since(usage(&target)?.1).unwrap_or_default();
                    if !keep.contains(&target) && age > ORPHAN_AGE {
                        fs::remove_dir_all(&target)?;
                        count += 1;
                    }
                }
            }
        }
        Ok(count)
    }
}
