use super::*;
use rt_infra::Context;
use serde_json::{Value, json};
use std::path::Path;
pub const RESPONSES: &str = "https://api.openai.com/v1/responses";
fn token(dir: &Path) -> Result<String> {
    let session: Value = serde_json::from_slice(&std::fs::read(dir.join("oauth/session.json"))?)?;
    ensure!(
        session["expires"].as_i64().unwrap_or_default() > chrono::Utc::now().timestamp_millis(),
        "登录已过期"
    );
    session["access_token"].as_str().filter(|value| !value.is_empty()).map(String::from).context("未登录")
}
pub fn signed_in(dir: &Path) -> bool {
    token(dir).is_ok()
}
pub async fn models(dir: &Path) -> Result<Vec<String>> {
    let data = reqwest::Client::new()
        .get("https://api.openai.com/v1/models")
        .bearer_auth(token(dir)?)
        .timeout(Duration::from_secs(15))
        .send()
        .await?
        .error_for_status()?
        .json::<Value>()
        .await?;
    let items = data["models"].as_array().or_else(|| data["data"].as_array()).context("模型列表无效")?;
    Ok(items
        .iter()
        .filter_map(|item| item["slug"].as_str().or(item["id"].as_str()).map(String::from))
        .collect())
}
pub async fn invoke(dir: &Path, request: &Request) -> Result<String> {
    let model = if request.model.is_empty() {
        models(dir).await?.into_iter().find(|id| !id.contains("codex")).context("无可用模型")?
    } else {
        request.model.clone()
    };
    let mut body = json!({"model":model,"input":request.prompt,"store":false,"stream":true});
    if let Some(level) = request.effort {
        body["reasoning"] = json!({"effort":level});
    }
    let stream = reqwest::Client::new()
        .post(RESPONSES)
        .bearer_auth(token(dir)?)
        .timeout(Duration::from_secs(180))
        .json(&body)
        .send()
        .await?
        .error_for_status()?
        .text()
        .await?;
    let mut text = String::new();
    for payload in stream.lines().filter_map(|line| line.strip_prefix("data: ")) {
        if payload == "[DONE]" {
            break;
        }
        let event: Value = serde_json::from_str(payload)?;
        match event["type"].as_str() {
            Some("response.output_text.delta") => {
                text.push_str(event["delta"].as_str().unwrap_or_default())
            }
            Some("response.completed") if !text.is_empty() => return Ok(text),
            _ => {}
        }
    }
    bail!("未收到完整终稿")
}
