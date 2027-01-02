use crate::schema::safe_path;
use rt_infra::{Context, Result, ensure};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
pub type Snapshot = BTreeMap<String, Vec<u8>>;
pub struct Sandbox {
    pub root: PathBuf,
    /// Everything to delete at the end: the files and the temporary folder beside them.
    home: PathBuf,
    pub(crate) before: Snapshot,
}
impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
    }
}
pub(crate) fn digest_file(path: &Path) -> Result<Vec<u8>> {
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
    Ok(digest.finalize().to_vec())
}
pub(crate) fn relative(root: &Path, path: &Path) -> Result<String> {
    let path = path.strip_prefix(root)?.to_str().context("非 UTF-8 文件名")?;
    Ok(path.replace(std::path::MAIN_SEPARATOR, "/"))
}
fn scan(root: &Path, dir: &Path, result: &mut Snapshot) -> Result<()> {
    ensure!(!dir.is_symlink(), "禁止替换隔离目录");
    for entry in dir.read_dir()? {
        let path = entry?.path();
        let relative = relative(root, &path)?;
        safe_path(root, &relative)?;
        if path.is_dir() {
            scan(root, &path, result)?;
        } else {
            result.insert(relative, digest_file(&path)?);
        }
    }
    Ok(())
}
pub fn snapshot(root: &Path) -> Result<Snapshot> {
    let mut result = Snapshot::new();
    scan(root, root, &mut result)?;
    Ok(result)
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
fn create(path: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    Ok(builder.create(path)?)
}
/// The temporary folder that belongs to a copy made by `export_in`. Other folders have none.
pub fn scratch_of(root: &Path) -> Option<PathBuf> {
    let home = root.parent().filter(|_| root.file_name().is_some_and(|name| name == "work"))?;
    let id = home.file_name()?.to_str()?.strip_prefix("rt-")?;
    uuid::Uuid::parse_str(id).ok()?;
    Some(home.join("tmp")).filter(|tmp| tmp.is_dir() && !tmp.is_symlink())
}
impl Sandbox {
    /// A copy in the temporary folder of the system, for checks and tests.
    pub fn export<'a>(source: &Path, paths: impl IntoIterator<Item = &'a String>) -> Result<Self> {
        let home = std::env::temp_dir().join(format!("rt-{}", uuid::Uuid::new_v4()));
        create(&home)?;
        Self { root: home.clone(), home, before: Snapshot::new() }.fill(source, paths)
    }
    /// A copy for a member, with a private temporary folder beside it.
    pub fn export_in<'a>(
        base: &Path,
        source: &Path,
        paths: impl IntoIterator<Item = &'a String>,
    ) -> Result<Self> {
        let home = base.join(format!("rt-{}", uuid::Uuid::new_v4()));
        create(&home)?;
        let copy = Self { root: home.join("work"), home, before: Snapshot::new() };
        create(&copy.root)?;
        create(&copy.home.join("tmp"))?;
        copy.fill(source, paths)
    }
    /// Copies whole projects, so it stays off the threads that serve the interface.
    pub async fn prepare(base: Option<&Path>, source: &Path, paths: Vec<String>) -> Result<Self> {
        let (base, source) = (base.map(Path::to_owned), source.to_owned());
        tokio::task::spawn_blocking(move || match base {
            Some(base) => Self::export_in(&base, &source, &paths),
            None => Self::export(&source, &paths),
        })
        .await?
    }
    fn fill<'a>(mut self, source: &Path, paths: impl IntoIterator<Item = &'a String>) -> Result<Self> {
        for path in paths {
            copy_file(source, &self.root, path)?;
        }
        self.before = snapshot(&self.root)?;
        Ok(self)
    }
    pub fn digest(&self) -> String {
        let mut hash = Sha256::new();
        for (path, value) in &self.before {
            hash.update(path);
            hash.update(value);
        }
        hex::encode(hash.finalize())
    }
    /// For copies that no member touches. `changes::changed` also knows build products.
    pub fn verify(&self, allowed: &[String]) -> Result<Vec<String>> {
        compare(&self.before, &snapshot(&self.root)?, allowed)
    }
}
pub(crate) fn compare(before: &Snapshot, after: &Snapshot, allowed: &[String]) -> Result<Vec<String>> {
    let mut changes = vec![];
    for path in before.keys().chain(after.keys().filter(|path| !before.contains_key(*path))) {
        if before.get(path) != after.get(path) {
            ensure!(allowed.contains(path), "越界修改 {path}");
            changes.push(path.clone());
        }
    }
    Ok(changes)
}
