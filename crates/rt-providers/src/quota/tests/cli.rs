//! Runs small scripts in place of the real CLIs.
use crate::{quota::QuotaExhausted, *};
use rt_infra::Result;
use rt_protocol::{QuotaSource, QuotaWindow};
use serde_json::json;
use std::{fs, os::unix::fs::PermissionsExt, path::Path};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

fn install(dir: &Path, id: &str, script: &str) -> Result<ProviderRegistry> {
    let path = dir.join(id);
    fs::write(&path, format!("#!/bin/sh\ncat >/dev/null\n{script}\n"))?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o700))?;
    let secret = json!({"binaryPath":path,"apiKey":"sk-secret-value"});
    config::configure(dir, id, &secret)?;
    Ok(ProviderRegistry::at(dir.into()))
}
async fn ask(registry: &ProviderRegistry, id: &str, dir: &Path) -> Result<String> {
    let request = Request {
        model: "gemini-3-pro".into(),
        cwd: dir.into(),
        prompt: "你好".into(),
        ..Default::default()
    };
    registry.get(id).unwrap().invoke(request, Default::default()).await
}

#[tokio::test]
async fn claude_and_codex_failures_keep_their_reset_time() -> Result<()> {
    let dir = tempfile::tempdir()?;
    for (id, script) in [
        ("claude", "echo 'Claude AI usage limit reached|4102444800'"),
        ("claude", "echo 'limit sk-secret-value' >&2; echo 'usage limit reached|4102444800' >&2; exit 1"),
        ("codex", "echo 'usage limit reached|4102444800' >&2; exit 1"),
    ] {
        let registry = install(dir.path(), id, script)?;
        let error = ask(&registry, id, dir.path()).await.unwrap_err();
        let found = error.downcast::<QuotaExhausted>()?;
        assert_eq!(found.reset_at_ms, Some(4_102_444_800_000), "{script}");
        assert!(!found.diagnostic.contains("secret"));
    }
    let registry = install(dir.path(), "claude", "echo 'Invalid authentication credentials' >&2; exit 1")?;
    let error = ask(&registry, "claude", dir.path()).await.unwrap_err();
    assert!(!error.is::<QuotaExhausted>());
    Ok(())
}

#[tokio::test]
async fn agy_looks_up_the_reset_time_once() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let script = r#"cd "$(dirname "$0")"
if [ "$1" = usage ]; then
  echo x >> lookups
  printf 'Gemini Models\tWeekly Limit Remaining\t0%%\t2100-01-01T00:00:00Z\n'
  exit 0
fi
echo RESOURCE_EXHAUSTED >&2
exit 1"#;
    let registry = install(dir.path(), "agy", script)?;
    let found = ask(&registry, "agy", dir.path()).await.unwrap_err().downcast::<QuotaExhausted>()?;
    assert_eq!(found.key, "agy/gemini");
    assert_eq!((found.window, found.source), (QuotaWindow::Weekly, QuotaSource::Usage));
    assert_eq!(found.reset_at_ms, Some(4_102_444_800_000));
    assert_eq!(fs::read_to_string(dir.path().join("lookups"))?, "x\n");
    Ok(())
}

#[tokio::test]
async fn http_limits_keep_header_and_body() -> Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let base = format!("http://{}/v1", listener.local_addr()?);
    let server = tokio::spawn(async move {
        for (status, body) in [
            ("429 Too Many Requests\r\nRetry-After: 600", "{}".to_owned()),
            ("429 Too Many Requests", format!("insufficient_quota{}", " ".repeat(20_000))),
            ("200 OK", r#"{"error":{"code":"insufficient_quota"}}"#.into()),
            ("500 Internal Server Error", "usage limit".into()),
        ] {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 8192];
            let _ = socket.read(&mut request).await.unwrap();
            let length = body.len();
            let response = format!("HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}");
            // The client stops reading after 8 KiB.
            let _ = socket.write_all(response.as_bytes()).await;
        }
    });
    let dir = tempfile::tempdir()?;
    config::configure(dir.path(), "local", &json!({"baseUrl":base}))?;
    let registry = ProviderRegistry::at(dir.path().into());
    let limit = async || ask(&registry, "local", dir.path()).await.unwrap_err();
    let first = limit().await.downcast::<QuotaExhausted>()?;
    assert_eq!(first.source, QuotaSource::Header);
    assert!(first.reset_at_ms.is_some() && !first.billing);
    for _ in 0..2 {
        assert!(limit().await.downcast::<QuotaExhausted>()?.billing);
    }
    assert!(limit().await.to_string().contains("500"));
    server.await?;
    Ok(())
}
