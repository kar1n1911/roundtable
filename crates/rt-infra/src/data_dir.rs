use std::{env, path::PathBuf};
pub fn home() -> crate::Result<PathBuf> {
    ["HOME", "USERPROFILE"]
        .iter()
        .find_map(|key| env::var_os(key).filter(|path| !path.is_empty()))
        .map(PathBuf::from)
        .ok_or_else(|| anyhow::anyhow!("没有主目录"))
}
pub fn data_dir() -> crate::Result<PathBuf> {
    if let Some(path) = env::var_os("ROUNDTABLE_DATA_DIR").filter(|path| !path.is_empty()) {
        return Ok(path.into());
    }
    Ok(home()?.join(".orca-roundtable"))
}
