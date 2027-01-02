use crate::{AppService, ServerEvent};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::broadcast::error::RecvError,
    time::{Duration, timeout},
};
pub async fn serve(service: AppService, port: u16, ui: Option<PathBuf>) -> Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", port)).await?;
    listen(listener, service, ui.unwrap_or_else(|| "dist/ui".into())).await
}
pub async fn listen(listener: TcpListener, service: AppService, ui: PathBuf) -> Result<()> {
    ensure!(listener.local_addr()?.ip().is_loopback(), "仅允许本机");
    // Poll signal registration before acquiring the lease, even during startup.
    tokio::select! {
        biased;
        result = shutdown() => result,
        result = accept_loop(listener, service, ui) => result,
    }
}

async fn shutdown() -> Result<()> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut terminate = signal(SignalKind::terminate())?;
        tokio::select! {
            result = tokio::signal::ctrl_c() => result?,
            _ = terminate.recv() => {}
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await?;
    Ok(())
}

struct ListenerLease<'a> {
    state: &'a rt_infra::StateRepo,
    owner: &'a str,
}

impl Drop for ListenerLease<'_> {
    fn drop(&mut self) {
        if let Err(error) = self.state.release_lease(self.owner) {
            eprintln!("释放后台租约失败: {error:#}");
        }
    }
}

async fn accept_loop(listener: TcpListener, service: AppService, ui: PathBuf) -> Result<()> {
    let owner = uuid::Uuid::new_v4().to_string();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(2));
    let renew = || service.state.acquire_lease(&owner, chrono::Utc::now().timestamp_millis(), 6000);
    renew()?;
    let _lease = ListenerLease { state: &service.state, owner: &owner };
    service.state.reset_permissions()?;
    // Leftover files must not keep the daemon from starting.
    if let Err(error) = service.clean_quota_records() {
        eprintln!("清理额度断点失败: {error:#}");
    }
    // Declared after the lease, so it stops first.
    let _waker = crate::quota::Waker::start(service.clone());
    loop {
        let (socket, _) = tokio::select! {
            _ = heartbeat.tick() => {
                renew()?;
                continue;
            }
            result = listener.accept() => result?,
        };
        let app = service.clone();
        let root = ui.clone();
        tokio::spawn(async move {
            let _ = handle(socket, app, &root).await;
        });
    }
}
struct Request {
    method: String,
    path: String,
    body: Vec<u8>,
}
async fn read(socket: &mut TcpStream) -> Result<Request> {
    let mut buffer = vec![];
    let mut chunk = [0; 4096];
    let end = loop {
        let count = socket.read(&mut chunk).await?;
        ensure!(count > 0, "请求不完整");
        buffer.extend_from_slice(&chunk[..count]);
        ensure!(buffer.len() <= 32768, "请求头过大");
        if let Some(index) = buffer.windows(4).position(|part| part == b"\r\n\r\n") {
            break index + 4;
        }
    };
    let mut lines = std::str::from_utf8(&buffer[..end])?.lines();
    let mut first = lines.next().context("请求无效")?.split_whitespace();
    let method = first.next().context("缺少方法")?.to_owned();
    let path = first.next().context("缺少路径")?.split('?').next().unwrap().to_owned();
    let mut length = None;
    let mut host = None;
    let mut origin = None;
    let mut json = false;
    for line in lines.filter(|line| !line.is_empty()) {
        let (name, value) = line.split_once(':').context("无效请求头")?;
        let value = value.trim();
        match name.to_lowercase().as_str() {
            "host" => host = Some(value),
            "origin" => origin = Some(value),
            "content-type" => json = value.split(';').next() == Some("application/json"),
            "content-length" => {
                ensure!(length.is_none(), "重复长度");
                length = Some(value.parse::<usize>()?);
            }
            "transfer-encoding" => anyhow::bail!("不支持分块请求"),
            _ => {}
        }
    }
    let host = host.context("缺少 Host")?;
    ensure!(matches!(host.split(':').next(), Some("127.0.0.1" | "localhost")), "非本机请求");
    ensure!(origin.is_none_or(|url| url == format!("http://{host}")), "跨域请求");
    ensure!(method != "POST" || json, "需要 JSON");
    let size = length.unwrap_or_default();
    ensure!(size <= 8 * 1024 * 1024, "请求过大");
    let filled = buffer.len().saturating_sub(end).min(size);
    buffer.resize(end + size, 0);
    socket.read_exact(&mut buffer[end + filled..]).await?;
    Ok(Request { method, path, body: buffer.split_off(end) })
}
async fn send(socket: &mut TcpStream, status: &str, mime: &str, body: &[u8]) -> Result<()> {
    let headers = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()
    );
    socket.write_all(headers.as_bytes()).await?;
    socket.write_all(body).await?;
    Ok(())
}
async fn handle(mut socket: TcpStream, app: AppService, root: &Path) -> Result<()> {
    let Ok(Ok(request)) = timeout(Duration::from_secs(10), read(&mut socket)).await else {
        return send(&mut socket, "400 Bad Request", "text/plain", b"Invalid request").await;
    };
    let response = match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/api/events") => return stream(socket, app).await,
        ("GET", "/api/health") => json!({"ok":true,"version":env!("CARGO_PKG_VERSION"),"online":true}),
        ("POST", "/api/rpc") => match rpc(&app, &request.body).await {
            Ok(result) => json!({"ok":true,"result":result}),
            Err(error) => json!({"ok":false,"error":error.to_string()}),
        },
        ("GET", path) if matches!(path, "/" | "/app.js" | "/app.css") || path.starts_with("/assets/") => {
            if let Ok((mime, bytes)) = asset(root, path).await {
                return send(&mut socket, "200 OK", mime, &bytes).await;
            }
            return send(&mut socket, "404 Not Found", "text/plain", b"UI unavailable").await;
        }
        _ => return send(&mut socket, "404 Not Found", "text/plain", b"Not found").await,
    };
    send(&mut socket, "200 OK", "application/json", response.to_string().as_bytes()).await
}
async fn rpc(app: &AppService, body: &[u8]) -> Result<Value> {
    let input: Value = serde_json::from_slice(body)?;
    app.rpc(crate::rpc::field(&input, "method")?, input["params"].clone()).await
}
async fn asset(root: &Path, path: &str) -> Result<(&'static str, Vec<u8>)> {
    let name = if path == "/" { "index.html" } else { &path[1..] };
    rt_plan::schema::safe_path(root, name)?;
    let file = root.join(name).canonicalize()?;
    ensure!(file.starts_with(root.canonicalize()?) && file.is_file(), "路径越界");
    let mime = match file.extension().and_then(|ext| ext.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript",
        Some("css") => "text/css",
        Some("svg") => "image/svg+xml",
        Some("woff2") => "font/woff2",
        Some("png") => "image/png",
        _ => "application/octet-stream",
    };
    Ok((mime, tokio::fs::read(file).await?))
}
async fn stream(mut socket: TcpStream, app: AppService) -> Result<()> {
    let mut receiver = app.subscribe();
    socket
        .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\n\r\n")
        .await?;
    loop {
        let event = match timeout(Duration::from_secs(15), receiver.recv()).await {
            Ok(Ok(event)) => event,
            Ok(Err(RecvError::Lagged(_))) => ServerEvent::RoomUpdated { room: app.current() },
            Ok(Err(RecvError::Closed)) => return Ok(()),
            Err(_) => {
                socket.write_all(b": ping\n\n").await?;
                continue;
            }
        };
        socket
            .write_all(
                format!("event: room.updated\ndata: {}\n\n", serde_json::to_string(&event)?).as_bytes(),
            )
            .await?;
    }
}
