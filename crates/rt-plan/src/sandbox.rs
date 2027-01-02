use crate::schema::safe_path;
use rt_infra::{Context, Result, ensure};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
type Snapshot = BTreeMap<String, Vec<u8>>;
pub struct Sandbox {
    pub root: PathBuf,
    before: Snapshot,
}
impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}
fn scan(root: &Path, dir: &Path, result: &mut Snapshot) -> Result<()> {
    ensure!(!dir.is_symlink(), "禁止替换隔离目录");
    for entry in dir.read_dir()? {
        let path = entry?.path();
        let relative = path
            .strip_prefix(root)?
            .to_str()
            .context("非 UTF-8 文件名")?
            .replace(std::path::MAIN_SEPARATOR, "/");
        safe_path(root, &relative)?;
        if path.is_dir() {
            scan(root, &path, result)?;
            continue;
        }
        ensure!(path.is_file(), "非法文件");
        let mut digest = Sha256::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let metadata = path.metadata()?;
            ensure!(metadata.nlink() == 1, "禁止硬链接");
            digest.update(metadata.mode().to_le_bytes());
        }
        std::io::copy(&mut fs::File::open(path)?, &mut digest)?;
        result.insert(relative, digest.finalize().to_vec());
    }
    Ok(())
}
pub fn copy_file(source: &Path, destination: &Path, relative: &str) -> Result<()> {
    safe_path(source, relative)?;
    safe_path(destination, relative)?;
    let from = source.join(relative);
    let to = destination.join(relative);
    if from.try_exists()? {
        ensure!(from.is_file(), "输入不是普通文件");
        fs::create_dir_all(to.parent().context("缺少上级目录")?)?;
        fs::copy(from, to)?;
    } else if to.try_exists()? {
        fs::remove_file(to)?;
    }
    Ok(())
}
impl Sandbox {
    pub fn export<'a>(source: &Path, paths: impl IntoIterator<Item = &'a String>) -> Result<Self> {
        let root = std::env::temp_dir().join(format!("rt-{}", uuid::Uuid::new_v4()));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(&root)?;
        let mut copy = Self {
            root,
            before: Snapshot::new(),
        };
        for path in paths {
            copy_file(source, &copy.root, path)?;
        }
        scan(&copy.root, &copy.root, &mut copy.before)?;
        Ok(copy)
    }
    pub fn digest(&self) -> String {
        let mut hash = Sha256::new();
        for (path, value) in &self.before {
            hash.update(path);
            hash.update(value);
        }
        hex::encode(hash.finalize())
    }
    pub fn verify(&self, allowed: &[String]) -> Result<Vec<String>> {
        let mut after = Snapshot::new();
        scan(&self.root, &self.root, &mut after)?;
        let mut changes = vec![];
        for path in self.before.keys().chain(after.keys()) {
            if self.before.get(path) == after.get(path) || changes.contains(path) {
                continue;
            }
            ensure!(allowed.contains(path), "越界修改 {path}");
            changes.push(path.clone());
        }
        Ok(changes)
    }
}
