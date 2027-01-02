use crate::{ProviderRegistry, Request, SessionMode};
use rt_infra::{Context, Result, ensure};
use serde::Serialize;
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub model: String,
    pub reply: String,
    pub error: Option<String>,
}

pub async fn test(registry: &ProviderRegistry, id: &str, selected: Option<&str>) -> TestResult {
    let start = Instant::now();
    let cancel = CancellationToken::new();
    let mut model = selected.unwrap_or_default().trim().to_owned();
    let check = async {
        let adapter = registry.get(id).context("供应商不可用")?;
        let cfg = adapter.config()?;
        ensure!(cfg.custom || crate::config::IDS.contains(&id), "未知供应商");
        ensure!(cfg.enabled, "供应商已停用");
        if model.is_empty() {
            model = cfg.model(id)
        }
        if (id == "local" || cfg.custom && cfg.kind.as_deref() == Some("http")) && model.is_empty()
        {
            let ids = crate::adapters::local_http::models(&cfg, None).await?;
            let Some(first) = ids.first() else {
                return Ok("已连接，0 个模型".to_owned());
            };
            model = first.clone();
        }
        let request = Request {
            model: model.clone(),
            permission: rt_protocol::WorkspacePermission::Read,
            session: SessionMode::Ephemeral,
            by_hand: true,
            cwd: std::env::temp_dir(),
            prompt: "Reply with ONLY the word OK.".into(),
            ..Default::default()
        };
        let reply = adapter.invoke(request, cancel.clone()).await?;
        ensure!(!reply.trim().is_empty(), "空回复");
        Ok(cfg.redact(reply))
    };
    let result: Result<String> = tokio::time::timeout(Duration::from_secs(25), check)
        .await
        .unwrap_or_else(|_| {
            cancel.cancel();
            Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "连接测试超过 25 秒").into())
        });
    let (reply, error) = match result {
        Ok(reply) => (reply, None),
        Err(err) => (String::new(), Some(err.to_string())),
    };
    TestResult {
        ok: error.is_none(),
        latency_ms: start.elapsed().as_millis() as u64,
        model,
        reply,
        error,
    }
}
