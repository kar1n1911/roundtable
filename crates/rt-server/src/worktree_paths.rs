//! Where the engine keeps worktrees and the copies members work in. No other module builds these paths.
use anyhow::{Context, Result, ensure};
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};
use uuid::Uuid;

const SCRATCH: &str = "scratch";
const WORKTREES: &str = "worktrees";
const LEFTOVER_AGE: Duration = Duration::from_secs(7 * 24 * 3600);

/// The places of one delivery branch.
pub(crate) struct Places {
    id: Uuid,
    root: PathBuf,
}
impl Places {
    /// Accepts only names the engine gives: `roundtable/` and a plain UUID.
    pub fn new(data_dir: &Path, branch: &str) -> Result<Self> {
        let id = branch.strip_prefix("roundtable/").context("无效交付分支")?;
        let parsed = Uuid::parse_str(id).context("无效交付分支")?;
        ensure!(parsed.to_string() == id, "无效交付分支");
        Ok(Self { id: parsed, root: private_dir(data_dir, WORKTREES)? })
    }
    pub fn name(&self) -> String {
        format!("roundtable-{}", self.id)
    }
    pub fn delivery(&self) -> PathBuf {
        self.root.join(self.name())
    }
    /// The next free name for a worktree that is set aside.
    pub fn aside(&self, taken: &[PathBuf]) -> Result<PathBuf> {
        for number in 1.. {
            let path = self.root.join(format!("aside-{}-{number}", self.id));
            if !exists(&path)? && !taken.contains(&path) {
                return Ok(path);
            }
        }
        unreachable!()
    }
}

/// Only a missing entry counts as absent. An unreadable one may hold files of the user.
pub(crate) fn exists(path: &Path) -> Result<bool> {
    match path.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn private_dir(data_dir: &Path, name: &str) -> Result<PathBuf> {
    let path = data_dir.join(name);
    if !exists(&path)? {
        fs::create_dir_all(&path)?;
    }
    let metadata = path.symlink_metadata()?;
    ensure!(metadata.is_dir() && !metadata.is_symlink(), "数据目录中的 {name} 不是普通文件夹");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))?;
    }
    // Git lists worktrees with their links resolved.
    Ok(path.canonicalize()?)
}

pub(crate) fn scratch(data_dir: &Path) -> Result<PathBuf> {
    private_dir(data_dir, SCRATCH)
}

/// Deletes copies that a crash left behind. Rooms without a project also work in this folder, so
/// nothing with another name is touched.
pub(crate) fn sweep_scratch(data_dir: &Path, now: SystemTime) -> Result<()> {
    for entry in scratch(data_dir)?.read_dir()? {
        let entry = entry?;
        let name = entry.file_name();
        let ours = name.to_str().and_then(|name| name.strip_prefix("rt-")).is_some_and(|id| {
            Uuid::parse_str(id).is_ok_and(|parsed| parsed.to_string() == id)
        });
        let metadata = entry.metadata()?;
        let age = now.duration_since(metadata.modified()?).unwrap_or_default();
        if ours && metadata.is_dir() && age > LEFTOVER_AGE {
            fs::remove_dir_all(entry.path())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_names_of_the_engine_are_accepted() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let id = Uuid::new_v4();
        let places = Places::new(dir.path(), &format!("roundtable/{id}"))?;
        assert!(places.delivery().ends_with(format!("worktrees/roundtable-{id}")));
        fs::create_dir(places.aside(&[])?)?;
        let second = places.aside(&[])?;
        assert!(second.ends_with(format!("aside-{id}-2")));
        assert!(places.aside(&[second])?.ends_with(format!("aside-{id}-3")));
        for name in ["main", "roundtable/x", "roundtable/../x", "other/1"] {
            assert!(Places::new(dir.path(), name).is_err(), "{name}");
        }
        assert!(Places::new(dir.path(), &format!("roundtable/{}", id.simple())).is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = dir.path().join(WORKTREES).metadata()?.permissions().mode();
            assert_eq!(mode & 0o777, 0o700);
            let other = tempfile::tempdir()?;
            std::os::unix::fs::symlink(dir.path(), other.path().join(WORKTREES))?;
            assert!(Places::new(other.path(), &format!("roundtable/{id}")).is_err());
        }
        Ok(())
    }

    #[test]
    fn only_old_copies_are_swept() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = scratch(dir.path())?;
        let copy = root.join(format!("rt-{}", Uuid::new_v4()));
        for path in [&copy, &root.join("rt-notes"), &root.join("mine")] {
            fs::create_dir(path)?;
        }
        sweep_scratch(dir.path(), SystemTime::now())?;
        assert!(copy.exists());
        sweep_scratch(dir.path(), SystemTime::now() + LEFTOVER_AGE * 2)?;
        assert!(!copy.exists() && root.join("rt-notes").exists() && root.join("mine").exists());
        Ok(())
    }
}
