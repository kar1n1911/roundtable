use crate::AppService;
use anyhow::Result;
use serde_json::{Value, json};
use std::collections::HashMap;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    task::JoinSet,
};
pub const NAMES: [&str; 11] = [
    "converge",
    "goal",
    "wait_result",
    "plan_revise",
    "delivery_status",
    "ask_team",
    "research",
    "team_status",
    "list_teams",
    "research_control",
    "roundtable",
];
fn schema(name: &str) -> Value {
    if name == "converge" {
        return json!({"name":name,"description":"启动多模型收敛，查看统一交付与过程，列出历史或取消",
            "inputSchema":{"type":"object","required":["action"],"additionalProperties":false,
                "properties":{
                    "action":{"type":"string","enum":["start","status","runs","cancel"]},
                    "room":{"type":"string","default":"main"},
                    "goal":{"type":"string","description":"启动时必填"},
                    "run_id":{"type":"string"},
                    "nodes":{"type":"array","items":{"type":"string"}}
                }}});
    }
    let (description, required) = match name {
        "goal" => ("提出想法，起草待批准计划或启动独立研究", vec!["goal"]),
        "wait_result" => ("等待讨论、研究或计划结果", vec![]),
        "plan_revise" => ("按用户意见修订草案，不能批准", vec!["round", "change"]),
        "delivery_status" => ("读取交付状态", vec!["round"]),
        "ask_team" => ("向成员提问", vec!["body"]),
        "research" => ("发起匿名研究", vec!["body"]),
        "team_status" => ("查看房间与成员状态", vec![]),
        "list_teams" => ("列出房间", vec![]),
        "research_control" => ("重试、跳过或取消研究", vec!["round", "operation"]),
        _ => ("共享任务板，操作仅限看板", vec!["room", "who", "op"]),
    };
    let mut properties = json!({});
    for key in
        ["room", "project", "goal", "kind", "round", "change", "body", "who", "op", "operation", "member"]
    {
        properties[key] = json!({"type":"string"});
    }
    for key in ["seconds", "budget", "id", "after"] {
        properties[key] = json!({"type":"integer"});
    }
    properties["permission"] = json!({
        "type":"string","enum":["read","workspace","full"],
        "description":"预期的房间权限，必须与当前设置一致，不会改变授权"
    });
    properties["participants"] = json!({"type":"array","items":{"type":"string"}});
    properties["recover"] = json!({"type":"boolean"});
    properties["replace"] = json!({"type":"boolean"});
    json!({"name":name,"description":description,"inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false}})
}
pub async fn handle(app: &AppService, message: Value) -> Value {
    let id = &message["id"];
    let params = &message["params"];
    let result = match message["method"].as_str() {
        Some("initialize") => {
            json!({"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"roundtable","version":env!("CARGO_PKG_VERSION")}})
        }
        Some("ping") => json!({}),
        Some("tools/list") => json!({"tools":NAMES.map(schema)}),
        Some("tools/call") => {
            let name = params["name"].as_str().unwrap_or_default();
            if !NAMES.contains(&name) {
                return error(id, -32602, "未知工具");
            }
            let output = app.tool(name, &params["arguments"]).await;
            let failed = output.is_err();
            let text = output.map(|value| value.to_string()).unwrap_or_else(|error| error.to_string());
            json!({"content":[{"type":"text","text":text}],"isError":failed})
        }
        _ => return error(id, -32601, "未知方法"),
    };
    json!({"jsonrpc":"2.0","id":id,"result":result})
}
fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}
pub async fn run(app: AppService) -> Result<()> {
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    let mut out = tokio::io::stdout();
    let mut tasks = JoinSet::<Value>::new();
    let mut handles = HashMap::<String, tokio::task::AbortHandle>::new();
    let mut eof = false;
    while !eof || !tasks.is_empty() {
        tokio::select! {
            line = lines.next_line(), if !eof => {
                let Some(raw) = line? else { eof = true; continue };
                let Ok(message) = serde_json::from_str::<Value>(&raw) else {
                    tasks.spawn(async { error(&Value::Null, -32700, "JSON 无效") });
                    continue;
                };
                if message["method"] == "notifications/cancelled" {
                    if let Some(task) = handles.remove(&message["params"]["requestId"].to_string()) {
                        task.abort();
                    }
                    continue;
                }
                let Some(id) = message.get("id") else { continue };
                let service = app.clone();
                let key = id.to_string();
                let handle = tasks.spawn(async move { handle(&service, message).await });
                handles.insert(key, handle);
            }
            Some(result) = tasks.join_next(), if !tasks.is_empty() => {
                let Ok(response) = result else { continue };
                handles.remove(&response["id"].to_string());
                out.write_all(format!("{response}\n").as_bytes()).await?;
                out.flush().await?;
            }
        }
    }
    Ok(())
}
