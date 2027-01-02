use super::*;
use crate::config::ProviderConfig;
use rt_infra::Context;
use serde_json::{Value, json};
pub fn endpoint(cfg: &ProviderConfig, port: Option<u16>, path: &str) -> Result<String> {
    let mut url = reqwest::Url::parse(
        cfg.base_url
            .as_deref()
            .unwrap_or("http://127.0.0.1:1234/v1"),
    )?;
    if let Some(port) = port {
        url.set_port(Some(port)).ok().context("端口无效")?
    }
    Ok(format!("{}/{}", url.as_str().trim_end_matches('/'), path))
}
fn authorize(builder: reqwest::RequestBuilder, cfg: &ProviderConfig) -> reqwest::RequestBuilder {
    match &cfg.api_key {
        Some(k) => builder.bearer_auth(k),
        None => builder,
    }
}
fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(180))
        .build()?)
}
pub async fn models(cfg: &ProviderConfig, port: Option<u16>) -> Result<Vec<String>> {
    match remote(cfg, port).await {
        Ok(ids) => Ok(cfg.merged_models(ids)),
        Err(err) => {
            let manual = cfg.merged_models(vec![]);
            if manual.is_empty() {
                Err(err)
            } else {
                Ok(manual)
            }
        }
    }
}
pub async fn remote(cfg: &ProviderConfig, port: Option<u16>) -> Result<Vec<String>> {
    let response = authorize(client()?.get(endpoint(cfg, port, "models")?), cfg)
        .timeout(Duration::from_millis(2500))
        .send()
        .await?;
    response.error_for_status_ref()?;
    ensure!(
        response.status() == reqwest::StatusCode::OK,
        "HTTP {}",
        response.status()
    );
    let data = response.json::<Value>().await?;
    Ok(data["data"]
        .as_array()
        .context("模型格式错误")?
        .iter()
        .filter_map(|model| model["id"].as_str().map(String::from))
        .collect())
}
pub async fn invoke(cfg: &ProviderConfig, request: &Request) -> Result<String> {
    let model = if request.model.is_empty() {
        models(cfg, request.port)
            .await?
            .into_iter()
            .next()
            .context("未加载模型")?
    } else {
        request.model.clone()
    };
    let body =
        json!({"model":model,"messages":[{"role":"user","content":request.prompt}],"stream":false});
    let response = authorize(
        client()?.post(endpoint(cfg, request.port, "chat/completions")?),
        cfg,
    )
    .json(&body)
    .send()
    .await?;
    let data = limits::checked(response).await?.json::<Value>().await?;
    // Some gateways report a limit with status 200.
    if data["error"].is_object()
        && let Some(limit) = limits::failure(&data["error"].to_string())
    {
        return Err(limit.into());
    }
    data["choices"][0]["message"]["content"]
        .as_str()
        .filter(|text| !text.is_empty())
        .map(String::from)
        .context("没有回复")
}

#[tokio::test]
async fn loopback_models_and_reply() -> Result<()> {
    use tokio::{
        io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
    };
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = Some(listener.local_addr()?.port());
    let server = tokio::spawn(async move {
        for (route, body) in [
            ("GET /v1/models ", json!({"data":[{"id":"demo"}]})),
            (
                "POST /v1/chat/completions ",
                json!({"choices":[{"message":{"content":"回复"}}]}),
            ),
        ] {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = BufReader::new(&mut socket);
            let mut line = String::new();
            buffer.read_line(&mut line).await.unwrap();
            assert!(line.starts_with(route));
            let payload = body.to_string();
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                payload.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    let request = Request {
        port,
        prompt: "你好".into(),
        ..Default::default()
    };
    assert_eq!(invoke(&Default::default(), &request).await?, "回复");
    server.await?;
    Ok(())
}

pub async fn probe(s: &mut diagnostics::ProviderStatus, cfg: &ProviderConfig) {
    let method = match remote(cfg, None).await {
        Ok(ids) => {
            s.models = cfg.merged_models(ids);
            if s.has_api_key {
                "HTTP + API Key"
            } else {
                "Local HTTP"
            }
        }
        Err(err) => {
            let code = err
                .downcast_ref::<reqwest::Error>()
                .and_then(|e| e.status())
                .map(|v| v.as_u16());
            if code == Some(404) && s.has_api_key && !s.models.is_empty() {
                "HTTP + API Key (Manual Models)"
            } else {
                s.state = if matches!(code, Some(401 | 403)) {
                    "needs_auth"
                } else {
                    "unreachable"
                }
                .into();
                s.diagnostic = Some(err.to_string());
                return;
            }
        }
    };
    s.authenticated = true;
    s.auth_method = Some(method.into());
}
