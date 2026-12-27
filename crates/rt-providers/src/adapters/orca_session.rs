use super::*;
use rt_infra::Context;
use serde_json::Value;
pub fn available() -> bool {
    std::env::var_os("ORCA_CLI_COMMAND").is_some()
}
pub fn build(request: &Request, call: &mut Invocation) -> Result<()> {
    let SessionMode::Persistent { session_id, .. } = &request.session else {
        bail!("需要已绑定的 Orca 会话")
    };
    call.program = std::env::var("ORCA_CLI_COMMAND").context("未连接 Orca")?;
    call.args = vec![
        "agent".into(),
        "send".into(),
        format!("orca_session_id:{session_id}"),
        std::mem::take(&mut call.stdin),
        "--json".into(),
    ];
    Ok(())
}
fn strings(value: &Value) -> Vec<&str> {
    match value {
        Value::Array(items) => items.iter().flat_map(strings).collect(),
        Value::Object(map) => map.values().flat_map(strings).collect(),
        Value::String(text) => vec![text],
        _ => vec![],
    }
}
async fn agent(request: &Request, args: &[&str], cancel: &CancellationToken) -> Result<Value> {
    let mut command = vec!["agent".into()];
    command.extend(args.iter().map(|arg| arg.to_string()));
    command.push("--json".into());
    let output = rt_infra::process::run(
        &std::env::var("ORCA_CLI_COMMAND")?,
        &command,
        &request.cwd,
        "",
        Duration::from_secs(160),
        cancel,
    )
    .await?;
    let data: Value = serde_json::from_slice(&output.stdout)?;
    ensure!(data["ok"] == true, "Orca 操作失败");
    Ok(data["result"].clone())
}
pub async fn invoke(request: &Request, cancel: &CancellationToken) -> Result<String> {
    let SessionMode::Persistent { session_id, .. } = &request.session else {
        bail!("需要已绑定的 Orca 会话")
    };
    let id = format!("orca_session_id:{session_id}");
    let info = agent(request, &["show", &id], cancel).await?;
    let fields = strings(&info);
    ensure!(
        fields.contains(&"chat")
            && fields.iter().any(|name| matches!(name.to_lowercase().as_str(), "agy" | "antigravity")),
        "会话不匹配"
    );
    let receipt = uuid::Uuid::new_v4().to_string();
    let message = format!("不要调用工具，JSON 回答包含 receipt 字段 {receipt}\n{}", request.prompt);
    let sent = agent(request, &["send", &id, &message], cancel).await?;
    let key = sent["requestId"].as_str().context("没有回执")?;
    let result = agent(request, &["wait", key, "--timeout", "150"], cancel).await?;
    ensure!(strings(&result).contains(&"success"), "会话未完成");
    let entries = agent(request, &["read", &id, "--limit", "12"], cancel).await?;
    for text in strings(&entries) {
        if text != message
            && let Ok(reply) = reply_parser::parse_reply(text)
            && reply["receipt"] == receipt
        {
            return Ok(reply.to_string());
        }
    }
    bail!("没有匹配回复")
}
