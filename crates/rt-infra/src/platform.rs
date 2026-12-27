use std::{env, path::PathBuf};
pub fn executable(name: &str) -> Option<PathBuf> {
    env::split_paths(&env::var_os("PATH")?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(format!("{name}{}", env::consts::EXE_SUFFIX)))
        .find(|path| path.is_file())
}
pub fn clean_env(command: &mut tokio::process::Command) {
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
