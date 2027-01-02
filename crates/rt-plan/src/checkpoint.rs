//! Keeps the work of a task when a quota runs out, or when the process stops during review.
//! The files hold source code, so they stay in the private checkpoint folder.
use crate::schema::safe_path;
use rt_infra::{
    Context, Result, ensure,
    git::GitRepo,
    storage::{CheckpointId, Checkpoints},
};
use rt_protocol::{MemberRecord, WaitKind};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

/// Who did the work. A seat with another provider or model is somebody else.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Seat {
    pub who: String,
    pub provider: String,
    pub runtime: String,
    pub model: String,
}
impl From<&MemberRecord> for Seat {
    fn from(member: &MemberRecord) -> Self {
        Self {
            who: member.who.clone(),
            provider: member.provider.clone(),
            runtime: member.runtime.clone(),
            model: member.model.clone(),
        }
    }
}
impl Seat {
    pub fn matches(&self, member: &MemberRecord) -> bool {
        *self == Self::from(member)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum TaskCheckpoint {
    /// The implementation stopped halfway.
    Partial,
    /// Checks and tests passed. Only the review is missing.
    Frozen { summary: String, digest: String },
}

/// Ties a checkpoint to one approved plan and to the commit it was made from.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamp {
    pub version: u32,
    pub spec_hash: String,
    pub attempt: u64,
    pub commit: String,
    pub author: Seat,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct SavedFile {
    path: String,
    /// Unix permission bits, because checkpoint files themselves are always 0600.
    mode: u32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Saved {
    pub stamp: Stamp,
    pub work: TaskCheckpoint,
    files: Vec<SavedFile>,
    deleted: Vec<String>,
}
impl Saved {
    pub fn is_frozen(&self) -> bool {
        matches!(self.work, TaskCheckpoint::Frozen { .. })
    }
}

pub struct TaskStore {
    files: Checkpoints,
    id: CheckpointId,
    task: String,
    pub stamp: Stamp,
}

fn mode(path: &Path) -> Result<u32> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        Ok(path.metadata()?.permissions().mode() & 0o777)
    }
    #[cfg(not(unix))]
    {
        path.metadata()?;
        Ok(0)
    }
}

impl TaskStore {
    pub fn new(data_dir: &Path, room: &str, task: &str, stamp: Stamp) -> Result<Self> {
        Ok(Self {
            files: Checkpoints::open(data_dir)?,
            id: CheckpointId {
                kind: WaitKind::Plan,
                room: room.into(),
                target: stamp.version.to_string(),
            },
            task: task.into(),
            stamp,
        })
    }
    fn manifest(&self) -> String {
        format!("{}/state.json", self.task)
    }
    fn file(&self, path: &str) -> String {
        format!("{}/files/{path}", self.task)
    }
    /// Unreadable files and files of another plan count as absent.
    pub fn load(&self) -> Result<Option<Saved>> {
        let Some(raw) = self.files.load(&self.id, &self.manifest())? else {
            return Ok(None);
        };
        let saved: Option<Saved> = serde_json::from_slice(&raw).ok();
        Ok(saved.filter(|saved| {
            saved.stamp.version == self.stamp.version && saved.stamp.spec_hash == self.stamp.spec_hash
        }))
    }
    pub fn clear(&self) -> Result<()> {
        self.files.remove_part(&self.id, &self.task)
    }
    /// The manifest goes last. Without it the files of an interrupted save are never used.
    pub(crate) fn save(&self, root: &Path, changes: &[String], work: TaskCheckpoint) -> Result<()> {
        self.clear()?;
        let mut saved = Saved {
            stamp: self.stamp.clone(),
            work,
            files: vec![],
            deleted: vec![],
        };
        let result = (|| {
            for path in changes {
                safe_path(root, path)?;
                let source = root.join(path);
                if !source.try_exists()? {
                    saved.deleted.push(path.clone());
                    continue;
                }
                self.files.save(&self.id, &self.file(path), &fs::read(&source)?)?;
                saved.files.push(SavedFile {
                    path: path.clone(),
                    mode: mode(&source)?,
                });
            }
            self.files.save(&self.id, &self.manifest(), &serde_json::to_vec(&saved)?)
        })();
        if result.is_err() {
            let _ = self.clear();
        }
        result
    }
    /// Writes the saved changes over a fresh export, including deletions.
    pub(crate) fn restore(&self, saved: &Saved, root: &Path) -> Result<()> {
        for file in &saved.files {
            safe_path(root, &file.path)?;
            let content = self.files.load(&self.id, &self.file(&file.path))?;
            let target = root.join(&file.path);
            fs::create_dir_all(target.parent().context("缺少上级目录")?)?;
            fs::write(&target, content.context("断点文件缺失")?)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&target, fs::Permissions::from_mode(file.mode & 0o777))?;
            }
        }
        for path in &saved.deleted {
            safe_path(root, path)?;
            let target = root.join(path);
            if target.try_exists()? {
                fs::remove_file(target)?;
            }
        }
        Ok(())
    }
    /// True when a worktree left behind by a crash holds exactly this reviewed draft.
    pub fn left_behind(&self, saved: &Saved, root: &Path, paths: &[String], dirty: &[String]) -> Result<bool> {
        let TaskCheckpoint::Frozen { digest, .. } = &saved.work else {
            return Ok(false);
        };
        let known = |path: &String| saved.deleted.contains(path) || saved.files.iter().any(|f| f.path == *path);
        let copy = crate::sandbox::Sandbox::export(root, paths)?;
        Ok(dirty.iter().all(known) && copy.digest() == *digest)
    }
}

/// False when one of the paths changed since `commit`, or when that commit is gone.
pub(crate) async fn unchanged(git: &GitRepo, commit: &str, paths: &[&str]) -> bool {
    if paths.is_empty() {
        return true;
    }
    let compare = async {
        ensure!(!commit.is_empty() && !commit.starts_with('-'), "无效版本");
        let mut args = vec!["--literal-pathspecs", "diff", "--name-only", commit, "HEAD", "--"];
        args.extend(paths);
        git.command(&args).await
    };
    compare.await.is_ok_and(|changed| changed.is_empty())
}
