use crate::{Context, Result, ensure, git::GitRepo};
use rt_protocol::DirectoryOpenMode;
use sha2::{Digest, Sha256};
use std::path::Path;
pub fn project_room_id(canonical_path: &str) -> String {
    format!("proj_{}", &hex::encode(Sha256::digest(canonical_path))[..24])
}
pub async fn open_directory(path: &Path, mode: DirectoryOpenMode) -> Result<String> {
    let raw = path.to_string_lossy();
    ensure!(path.is_absolute() && !raw.starts_with("//") && !raw.starts_with(r"\\"), "需要本地绝对路径");
    if mode != DirectoryOpenMode::Existing {
        std::fs::create_dir_all(path)?;
        ensure!(path.read_dir()?.next().is_none(), "目录非空");
    }
    let real = path.canonicalize()?;
    ensure!(real.is_dir() && real.parent().is_some(), "目录无效");
    if mode == DirectoryOpenMode::InitGitRepo {
        let git = GitRepo::new(&real);
        git.command(&["init", "-b", "main"]).await?;
        git.command(&[
            "-c",
            "user.name=Roundtable",
            "-c",
            "user.email=roundtable@localhost",
            "commit",
            "--allow-empty",
            "-m",
            "Initial commit",
        ])
        .await?;
    }
    Ok(real.to_str().context("路径不是 UTF-8")?.trim_start_matches(r"\\?\").to_owned())
}
