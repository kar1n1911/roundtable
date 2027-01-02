//! What members may read. Their copies hold the tracked files only after the user agreed to that.
use crate::schema::safe_path;
use rt_infra::{Result, git::GitRepo};
use rt_protocol::PlanTaskSpec;
use std::{collections::BTreeSet, path::Path};

/// Tracked files without reserved paths such as `.env`, symbolic links and submodules.
pub async fn readable(root: &Path) -> Result<Vec<String>> {
    let mut files = GitRepo::new(root).list_tracked_files().await?;
    files.retain(|file| safe_path(root, file).is_ok() && !root.join(file).is_dir());
    Ok(files)
}

/// The paths a task names. Frozen drafts hold exactly these, so older checkpoints stay valid.
pub fn named(task: &PlanTaskSpec) -> Vec<String> {
    task.inputs.iter().chain(&task.files).cloned().collect()
}

pub fn visible(task: &PlanTaskSpec, readable: &[String], full: bool) -> Vec<String> {
    let extra = readable.iter().filter(|_| full).cloned();
    named(task).into_iter().chain(extra).collect::<BTreeSet<_>>().into_iter().collect()
}

pub(crate) fn instructions(full: bool) -> String {
    format!(
        "当前目录是本任务的独立项目副本{}。inputs 是重点参考。只能修改 files 列出的路径，\
         不要到其他目录查找或修改项目副本。临时文件请写入 TMPDIR。\n",
        if full { "，包含可以读取的项目源码" } else { "" }
    )
}
