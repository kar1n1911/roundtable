use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
const TARGETS: [(&str, &str, &str); 3] = [
    ("claude", "Claude Code", ".claude.json"),
    ("codex", "Codex", ".codex/config.toml"),
    ("cursor", "Cursor", ".cursor/mcp.json"),
];
fn read(path: &Path) -> Result<String> {
    if !path.try_exists()? {
        return Ok(String::new());
    }
    ensure!(!path.is_symlink() && path.is_file(), "配置路径不安全");
    Ok(fs::read_to_string(path)?)
}
fn update(raw: &str, toml: bool, install: bool, executable: &str) -> Result<(bool, Option<String>)> {
    if toml {
        let present = raw.lines().any(|line| {
            line.split('#').next().unwrap_or_default().replace([' ', '\t', '"', '\''], "")
                == "[mcp_servers.roundtable]"
        });
        if present || !install {
            return Ok((present, None));
        }
        ensure!(!raw.contains("mcp_servers.roundtable"), "已有 Roundtable 配置");
        let command = serde_json::to_string(executable)?;
        return Ok((
            true,
            Some(format!("{raw}\n[mcp_servers.roundtable]\ncommand = {command}\nargs = [\"mcp\"]\n")),
        ));
    }
    let mut config: Value = if raw.trim().is_empty() { json!({}) } else { serde_json::from_str(raw)? };
    let present = config["mcpServers"].get("roundtable").is_some();
    if present || !install {
        return Ok((present, None));
    }
    let servers = config.as_object_mut().context("配置格式错误")?.entry("mcpServers").or_insert(json!({}));
    servers
        .as_object_mut()
        .context("mcpServers 格式错误")?
        .insert("roundtable".into(), json!({"command":executable,"args":["mcp"]}));
    Ok((true, Some(serde_json::to_string_pretty(&config)?)))
}
fn write(path: &Path, old: &str, new: &str) -> Result<()> {
    let parent = path.parent().context("无效路径")?;
    fs::create_dir_all(parent)?;
    let temporary = parent.join(format!(".rt-{}", uuid::Uuid::new_v4()));
    let mut options = fs::OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.write(true).create_new(true).open(&temporary)?;
    file.write_all(new.as_bytes())?;
    file.sync_all()?;
    drop(file);
    ensure!(read(path)? == old, "配置已变化");
    fs::rename(temporary, path)?;
    Ok(())
}
fn engine_path(current: PathBuf, binary: Option<PathBuf>) -> Result<PathBuf> {
    let path = match binary {
        Some(path) => path,
        None if matches!(
            current.file_name().and_then(|part| part.to_str()),
            Some("RoundtableMac" | "Roundtable")
        ) =>
        {
            let sibling = current.with_file_name("roundtable");
            ensure!(sibling.canonicalize()? != current.canonicalize()?, "引擎与主程序路径冲突");
            sibling
        }
        None => current,
    };
    ensure!(path.is_absolute() && path.is_file(), "需要有效的引擎绝对路径");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        ensure!(path.metadata()?.permissions().mode() & 0o111 != 0, "引擎不可执行");
    }
    Ok(path)
}

pub fn targets(home: &Path, target: Option<&str>, binary: Option<PathBuf>) -> Result<Value> {
    ensure!(target.is_none_or(|name| TARGETS.iter().any(|item| item.0 == name)), "未知客户端");
    let executable = engine_path(std::env::current_exe()?, binary)?;
    let command = executable.to_str().context("程序路径不是 UTF-8")?;
    let mut items = vec![];
    for (id, label, relative) in TARGETS {
        let path = home.join(relative);
        let raw = read(&path)?;
        let (installed, contents) = update(&raw, id == "codex", target == Some(id), command)?;
        if let Some(contents) = contents {
            write(&path, &raw, &contents)?;
        }
        items.push(
            json!({"id":id,"label":label,"configPath":path,"installed":installed,"binaryPath":command}),
        );
    }
    Ok(json!({"targets":items}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_sibling_and_explicit_engine() -> Result<()> {
        let home = tempfile::tempdir()?;
        let gui = home.path().join("RoundtableMac");
        let engine = home.path().join("roundtable");
        fs::write(&gui, "gui")?;
        fs::write(&engine, "engine")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&engine, fs::Permissions::from_mode(0o755))?;
        }
        assert_eq!(engine_path(gui, None)?, engine);
        assert!(targets(home.path(), Some("cursor"), Some("relative".into())).is_err());
        targets(home.path(), Some("cursor"), Some(engine.clone()))?;
        let config: Value = serde_json::from_str(&read(&home.path().join(".cursor/mcp.json"))?)?;
        assert_eq!(config["mcpServers"]["roundtable"], json!({"command":engine,"args":["mcp"]}));
        Ok(())
    }
}
