use crate::{ControlPlane, RunRequest};
use anyhow::{Context, Result, ensure};
use serde_json::json;
use std::{path::PathBuf, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::broadcast,
    time::timeout,
};

struct Server {
    plane: Arc<ControlPlane>,
    root: PathBuf,
}

pub async fn listen(
    listener: TcpListener,
    plane: Arc<ControlPlane>,
    ui_dir: PathBuf,
) -> Result<()> {
    ensure!(listener.local_addr()?.ip().is_loopback(), "仅支持本机访问");
    let server = Arc::new(Server {
        plane,
        root: ui_dir,
    });
    let shutdown = tokio::signal::ctrl_c();
    tokio::pin!(shutdown);
    loop {
        tokio::select! {
            result = &mut shutdown => {
                let _ = server.plane.stop_local().await;
                return Ok(result?)
            }
            connection = listener.accept() => {
                let (socket, _) = connection?;
                let server = server.clone();
                tokio::spawn(async move {
                    // A client can disconnect at any time, especially during SSE.
                    let _ = server.handle(socket).await;
                });
            }
        }
    }
}

const JSON: &str = "application/json; charset=utf-8";

impl Server {
    async fn asset(&self, name: &str) -> Result<Vec<u8>> {
        let root = tokio::fs::canonicalize(&self.root).await?;
        let file = tokio::fs::canonicalize(root.join(name)).await?;
        ensure!(file.starts_with(root), "文件超出静态目录");
        Ok(tokio::fs::read(file).await?)
    }

    async fn handle(&self, mut stream: TcpStream) -> Result<()> {
        let request = timeout(Duration::from_secs(10), read_request(&mut stream)).await?;
        let response = match request {
            Ok(Request::Events) => return self.events(&mut stream).await,
            Ok(Request::Runs) => self.plane.runs().and_then(json_body),
            Ok(Request::Snapshot(id)) => self.plane.snapshot(id.as_deref()).and_then(json_body),
            Ok(Request::Run(req)) => self.plane.start(req).and_then(json_body),
            Ok(Request::Cancel) => self.plane.cancel().await.and_then(json_body),
            Ok(Request::Asset(name, mime)) => {
                let Ok(bytes) = self.asset(name).await else {
                    return respond(
                        &mut stream,
                        "404 Not Found",
                        JSON,
                        br#"{"error":"missing asset"}"#,
                    )
                    .await;
                };
                Ok((mime, bytes))
            }
            Err(err) => Err(err),
        };
        match response {
            Ok((mime, body)) => respond(&mut stream, "200 OK", mime, &body).await,
            Err(error) => {
                respond(
                    &mut stream,
                    "400 Bad Request",
                    JSON,
                    &serde_json::to_vec(&json!({"error":error.to_string()}))?,
                )
                .await
            }
        }
    }

    async fn events(&self, stream: &mut TcpStream) -> Result<()> {
        let mut changes = self.plane.subscribe();
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n: connected\n\n").await?;
        loop {
            let id = match timeout(Duration::from_secs(15), changes.recv()).await {
                Ok(Ok(id)) => id,
                Ok(Err(broadcast::error::RecvError::Lagged(_))) => {
                    self.plane.snapshot(None)?.run_id
                }
                Ok(Err(_)) => return Ok(()),
                Err(_) => {
                    stream.write_all(b": heartbeat\n\n").await?;
                    continue;
                }
            };
            let data = format!("event: run.updated\ndata: {}\n\n", json!({"runId":id}));
            stream.write_all(data.as_bytes()).await?;
        }
    }
}

fn json_body(value: impl serde::Serialize) -> Result<(&'static str, Vec<u8>)> {
    Ok((JSON, serde_json::to_vec(&value)?))
}

enum Request {
    Snapshot(Option<String>),
    Events,
    Runs,
    Run(RunRequest),
    Cancel,
    Asset(&'static str, &'static str),
}

async fn read_request(stream: &mut TcpStream) -> Result<Request> {
    let mut bytes = Vec::new();
    let mut buffer = [0; 4096];
    let mut headers = [httparse::EMPTY_HEADER; 48];
    let mut request = httparse::Request::new(&mut headers);
    loop {
        let n = stream.read(&mut buffer).await?;
        ensure!(n > 0, "请求不完整");
        bytes.extend_from_slice(&buffer[..n]);
        ensure!(bytes.len() <= 16384, "请求头过长");
        if bytes.windows(4).any(|s| s == b"\r\n\r\n") {
            break;
        }
    }
    let httparse::Status::Complete(offset) = request.parse(&bytes)? else {
        anyhow::bail!("请求头不完整")
    };
    let header = |key: &str| -> Result<Option<&str>> {
        let mut values = request
            .headers
            .iter()
            .filter(|h| h.name.eq_ignore_ascii_case(key));
        let value = values
            .next()
            .map(|h| std::str::from_utf8(h.value))
            .transpose()?;
        ensure!(values.next().is_none(), "请求头重复");
        Ok(value)
    };
    let host = header("host")?.context("缺少 Host")?;
    let address = stream.local_addr()?;
    ensure!(
        host == address.to_string() || host == format!("localhost:{}", address.port()),
        "Host 无效"
    );
    if let Some(origin) = header("origin")? {
        ensure!(origin == format!("http://{host}"), "来源无效")
    }
    let path = request
        .path
        .unwrap_or_default()
        .split('?')
        .next()
        .unwrap_or_default();
    Ok(match (request.method.unwrap_or_default(), path) {
        ("GET", "/api/demo/snapshot") => Request::Snapshot(
            request
                .path
                .unwrap_or_default()
                .split(['?', '&'])
                .find_map(|q| q.strip_prefix("runId=").map(String::from)),
        ),
        ("GET", "/api/demo/runs") => Request::Runs,
        ("POST", "/api/demo/cancel") => Request::Cancel,
        ("GET", "/api/demo/events") => Request::Events,
        ("GET", "/" | "/index.html") => Request::Asset("index.html", "text/html; charset=utf-8"),
        ("GET", "/app.js") => Request::Asset("app.js", "text/javascript; charset=utf-8"),
        ("GET", "/app.css") => Request::Asset("app.css", "text/css; charset=utf-8"),
        ("POST", "/api/demo/run") => {
            ensure!(header("transfer-encoding")?.is_none(), "不支持分块请求");
            ensure!(
                header("content-type")?.and_then(|v| v.split(';').next())
                    == Some("application/json"),
                "需要 JSON"
            );
            let length = header("content-length")?
                .context("缺少正文长度")?
                .parse::<usize>()?;
            ensure!(length <= 65536, "请求过大");
            let received = bytes.len();
            ensure!(received <= offset + length, "正文长度错误");
            bytes.resize(offset + length, 0);
            stream.read_exact(&mut bytes[received..]).await?;
            Request::Run(serde_json::from_slice(&bytes[offset..])?)
        }
        _ => anyhow::bail!("未知请求"),
    })
}

async fn respond(stream: &mut TcpStream, status: &str, mime: &str, body: &[u8]) -> Result<()> {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body).await?;
    Ok(())
}
