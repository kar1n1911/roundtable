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
    let response = reqwest::Client::new()
        .get("https://api.openai.com/v1/models")
        .bearer_auth(token(dir)?)
        .timeout(Duration::from_secs(15))
        .send()
        .await?;
    let data = limits::checked(response).await?.json::<Value>().await?;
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
    let response = reqwest::Client::new()
        .post(RESPONSES)
        .bearer_auth(token(dir)?)
        .timeout(Duration::from_secs(180))
        .json(&body)
        .send()
        .await?;
    read_stream(&limits::checked(response).await?.text().await?)
}
fn read_stream(stream: &str) -> Result<String> {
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
            Some("error" | "response.failed" | "response.incomplete") => {
                let error = [&event["error"], &event["response"]["error"], &event]
                    .into_iter()
                    .find(|value| value.is_object())
                    .map(Value::to_string)
                    .unwrap_or_default();
                if let Some(limit) = limits::failure(&error) {
                    return Err(limit.into());
                }
                bail!("ChatGPT 推理失败")
            }
            Some("response.completed") if !text.is_empty() => return Ok(text),
            _ => {}
        }
    }
    bail!("未收到完整终稿")
}
#[test]
fn stream_errors_keep_their_limit() {
    let read = |event: Value| read_stream(&format!("data: {event}\n\n")).unwrap_err();
    for error in [
        json!({"code":"insufficient_quota"}),
        json!({"code":"usage_limit","resets_in_seconds":90}),
        json!({"code":"usage_limit_reached"}),
    ] {
        for event in [
            json!({"type":"error","error":error}),
            json!({"type":"response.failed","response":{"error":error,"output":[]}}),
        ] {
            assert!(read(event).is::<crate::quota::QuotaExhausted>(), "{error}");
        }
    }
    let other = read(json!({"type":"error","error":{"code":"invalid_model"}}));
    assert_eq!(other.to_string(), "ChatGPT 推理失败");
}
