use super::*;
pub fn build(request: &Request, call: &mut Invocation) {
    let sandbox = match request.permission {
        WorkspacePermission::Read => "read-only",
        WorkspacePermission::Workspace => "workspace-write",
        WorkspacePermission::Full => "danger-full-access",
    };
    let args = &mut call.args;
    args.push("exec".into());
    match &request.session {
        SessionMode::Ephemeral => args.push("--ephemeral".into()),
        SessionMode::Persistent { session_id, resume: true } => {
            args.extend([
                "resume".into(),
                session_id.clone(),
                "-c".into(),
                format!("sandbox_mode={sandbox:?}"),
            ]);
        }
        SessionMode::Persistent { .. } => {}
    }
    if !matches!(request.session, SessionMode::Persistent { resume: true, .. }) {
        args.extend(["-s".into(), sandbox.into()]);
    }
    if matches!(request.session, SessionMode::Persistent { .. }) {
        args.push("--json".into());
    }
    args.push("--skip-git-repo-check".into());
    options(request, args, true);
    args.push("-".into());
}
pub fn models() -> Result<Vec<String>> {
    let home = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or(rt_infra::data_dir::home()?.join(".codex"));
    let path = home.join("models_cache.json");
    if !path.try_exists()? {
        return Ok(vec![]);
    }
    let cache: serde_json::Value = serde_json::from_slice(&std::fs::read(path)?)?;
    Ok(cache["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|item| item["visibility"] != "hide")
        .filter_map(|item| item["slug"].as_str().map(String::from))
        .collect())
}
pub fn parse_events(text: &str, request: &Request) -> Result<String> {
    use rt_infra::Context;
    let mut last = None;
    for line in text.lines() {
        let event: serde_json::Value = serde_json::from_str(line)?;
        match event["type"].as_str() {
            Some("thread.started") => {
                if let (Some(slot), Some(id)) = (&request.thread_id, event["thread_id"].as_str()) {
                    let _ = slot.set(id.into());
                }
            }
            Some("item.completed") if event["item"]["type"] == "agent_message" => {
                last = event["item"]["text"].as_str().map(String::from)
            }
            Some("turn.failed") => {
                if let Some(limit) = limits::failure(&event["error"].to_string()) {
                    return Err(limit.into());
                }
                bail!("Codex 会话失败")
            }
            _ => {}
        }
    }
    last.context("没有收到 Codex 终稿")
}
/// Why the last turn of a `--json` run failed. Other events can hold the text of the answer.
pub fn failed_turn(stdout: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(stdout);
    text.lines().rev().find_map(|line| {
        let event: serde_json::Value = serde_json::from_str(line).ok()?;
        match event["type"].as_str()? {
            "turn.failed" => Some(event["error"].to_string()),
            "error" => Some(event.to_string()),
            _ => None,
        }
    })
}
#[test]
fn captures_thread() {
    let slot = std::sync::Arc::new(std::sync::OnceLock::new());
    let request = Request { thread_id: Some(slot.clone()), ..Default::default() };
    let raw = r#"{"type":"thread.started","thread_id":"abc"}
{"type":"item.completed","item":{"type":"agent_message","text":"done"}}"#;
    assert_eq!(parse_events(raw, &request).unwrap(), "done");
    assert_eq!(slot.get().unwrap(), "abc");
}
