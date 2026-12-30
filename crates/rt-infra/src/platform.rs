use std::{
    env,
    path::{Path, PathBuf},
};

fn runnable(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute())
        .collect();
    #[cfg(unix)]
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    if let Ok(home) = crate::data_dir::home() {
        dirs.extend([".local/bin", ".cargo/bin", ".npm-global/bin"].map(|p| home.join(p)));
        #[cfg(windows)]
        dirs.push(home.join("AppData/Roaming/npm"));
    }
    dirs
}

pub fn executable(name: &str) -> Option<PathBuf> {
    search_dirs()
        .into_iter()
        .map(|dir| dir.join(format!("{name}{}", env::consts::EXE_SUFFIX)))
        .find(|p| runnable(p))
}

pub fn resolve_executable(name: &str, custom: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = custom.map(str::trim).filter(|s| !s.is_empty()) {
        let path = match raw.strip_prefix("~/") {
            Some(rest) => crate::data_dir::home().ok()?.join(rest),
            None => PathBuf::from(raw),
        };
        // A configured path pins the program that may receive this provider's key.
        return (path.is_absolute() && runnable(&path)).then_some(path);
    }
    executable(name)
}

pub fn clean_env(command: &mut tokio::process::Command) {
    // npm launchers may use /usr/bin/env node even when the CLI path is absolute.
    if let Ok(path) = env::join_paths(search_dirs()) {
        command.env("PATH", path);
    }
    for (name, _) in env::vars_os() {
        let key = name.to_string_lossy().to_ascii_uppercase();
        if key.ends_with("_API_KEY")
            || key.ends_with("_TOKEN")
            || key.starts_with("ANTHROPIC_")
            || key.starts_with("OPENAI_")
            || key.starts_with("GEMINI_")
            || key.starts_with("CLAUDECODE")
            || key.starts_with("GIT_")
            || key == "GOOGLE_APPLICATION_CREDENTIALS"
        {
            command.env_remove(name);
        }
    }
    #[cfg(windows)]
    command.creation_flags(0x08000000);
}
