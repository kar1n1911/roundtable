use super::*;
pub fn company(model: &str) -> CompanyId {
    let name = model.to_lowercase();
    if name.starts_with("claude-") {
        CompanyId::Anthropic
    } else if name.starts_with("gpt-") {
        CompanyId::OpenAi
    } else {
        CompanyId::Google
    }
}
pub fn build(request: &Request, call: &mut Invocation) {
    let read = request.permission == WorkspacePermission::Read;
    let mode = if read { "plan" } else { "accept-edits" };
    let settings = if read {
        serde_json::json!({"toolPermission":"request-review","allowNonWorkspaceAccess":false,"permissions":{"deny":["command(*)","write_file(*)"]}})
    } else {
        serde_json::json!({"toolPermission":"proceed-in-sandbox","allowNonWorkspaceAccess":request.permission==WorkspacePermission::Full})
    };
    call.args = [
        "--sandbox",
        "--mode",
        mode,
        "--disable-slash-commands",
        "--output-format",
        "text",
        "--settings",
    ]
    .map(String::from)
    .to_vec();
    call.args.push(settings.to_string());
    options(request, &mut call.args, false);
    call.args
        .extend(["-p".into(), std::mem::take(&mut call.stdin)]);
}
pub async fn models(cfg: &config::ProviderConfig) -> Result<Vec<String>> {
    let program = cfg
        .binary("agy")
        .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))?;
    let output = rt_infra::process::run_with_key(
        &program.to_string_lossy(),
        &["models".into()],
        &std::env::temp_dir(),
        "",
        Duration::from_secs(12),
        &Default::default(),
        cfg.key("agy"),
    )
    .await?;
    ensure!(output.status.success(), "无法查询 agy 模型");
    let pattern = regex::Regex::new(r"(?i)^(gemini|claude|gpt|models/)[-\w./]*$")?;
    let raw = String::from_utf8(output.stdout)?;
    Ok(raw
        .lines()
        .filter_map(|line| line.split_whitespace().find(|word| pattern.is_match(word)))
        .map(String::from)
        .collect())
}
