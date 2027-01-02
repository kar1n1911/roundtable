mod builtin;
use super::*;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

async fn configure(app: &AppService, args: Value) -> Result<Value> {
    Ok(app.rpc("providers.configure", args).await?["provider"].take())
}

async fn isolated(dir: &std::path::Path) -> Result<AppService> {
    let app = AppService::open(dir)?;
    for id in rt_providers::config::IDS {
        configure(&app, json!({"id":id,"enabled":false})).await?;
    }
    Ok(app)
}

async fn remove(app: &AppService, id: &str) -> Result<()> {
    let removed = app.rpc("providers.remove", json!({"id":id})).await?;
    assert_eq!(removed["ok"], true);
    assert_eq!(removed["providers"].as_array().unwrap().len(), 5);
    assert!(app.providers.get(id).is_none());
    assert_eq!(
        app.rpc("providers.test", json!({"id":id})).await?["ok"],
        false
    );
    Ok(())
}

#[tokio::test]
async fn custom_http_lifecycle() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = isolated(dir.path()).await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let base = format!("http://{}/v1", listener.local_addr()?);
    let server = tokio::spawn(async move {
        for code in [200, 200, 200, 200, 404, 404, 401] {
            let mut reader = BufReader::new(listener.accept().await?.0);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert!(reader.read_line(&mut headers).await? > 0);
            }
            let headers = headers.to_ascii_lowercase();
            assert_eq!(
                headers.contains("authorization: bearer test-key"),
                code != 401
            );
            let data = if headers.starts_with("get /v1/models ") {
                json!({"data":[{"id":"remote"},{"id":"remote"}]})
            } else {
                assert!(headers.starts_with("post /v1/chat/completions "));
                let len = headers
                    .lines()
                    .find_map(|s| s.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()?;
                let mut bytes = vec![0; len];
                reader.read_exact(&mut bytes).await?;
                let body: Value = serde_json::from_slice(&bytes)?;
                assert_eq!(body["model"], "manual");
                json!({"choices":[{"message":{"content":body["messages"][0]["content"]}}]})
            }
            .to_string();
            reader.get_mut().write_all(format!("HTTP/1.1 {code} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{data}",data.len()).as_bytes()).await?;
        }
        Ok::<_, anyhow::Error>(())
    });
    let args = json!({"id":"my-router","kind":"http","custom":true,"label":"Router","company":"OpenAI","baseUrl":base,"apiKey":"test-key","defaultModel":"manual","customModels":["manual","remote"],"disabledModels":["remote"]});
    let status = configure(&app, args).await?;
    assert_eq!(status["isCustom"], true);
    assert_eq!(status["models"], json!(["remote", "manual"]));
    assert_eq!(status["state"], "connected");
    let ids = app
        .rpc("providers.models", json!({"provider":"my-router"}))
        .await?;
    assert_eq!(ids["ids"], json!(["manual"]));
    let input = json!({"id":"my-router"});
    let check = app.rpc("providers.test", input.clone()).await?;
    assert_eq!(check["reply"], "Reply with ONLY the word OK.");
    let adapter = app.providers.get("my-router").unwrap();
    assert_eq!(adapter.resolve_company(""), CompanyId::OpenAi);
    let req = Request {
        prompt: "run".into(),
        ..Default::default()
    };
    assert_eq!(
        adapter.invoke(req.clone(), Default::default()).await?,
        "run"
    );
    let manual = configure(&app, input).await?;
    assert_eq!(manual["authMethod"], "HTTP + API Key (Manual Models)");
    assert_eq!(adapter.list_models(None).await?, vec!["manual"]);
    let logged_out = configure(&app, json!({"id":"my-router","clearApiKey":true})).await?;
    assert_eq!(logged_out["state"], "needs_auth");
    server.await??;
    assert_eq!(
        configure(&app, json!({"id":"my-router","apiKey":"test-key"})).await?["state"],
        "unreachable"
    );
    remove(&app, "my-router").await?;
    assert!(adapter.invoke(req, Default::default()).await.is_err());
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn custom_cli_lifecycle() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir()?;
    let app = isolated(dir.path()).await?;
    let bin = dir.path().join("custom tool");
    std::fs::write(
        &bin,
        r#"#!/bin/sh
if [ "$1" = --version ]; then echo fixture; exit; fi
[ "$MY_API_KEY" = "test-key" ] || exit 2
case "$TMPDIR" in */private) printf %s "$TMPDIR,$TMP,$TEMP"; exit;; esac
if [ "$1" = stdin ]; then cat; else printf '%s|' "$@"; fi
"#,
    )?;
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o700))?;
    let args = json!({"id":"my-agent","custom":true,"kind":"cli","binaryPath":bin,"label":"Agent","company":"Studio","args":["stdin"],"apiKeyEnv":"MY_API_KEY","customModels":["a"]});
    assert_eq!(configure(&app, args).await?["state"], "needs_auth");
    let status = configure(
        &app,
        json!({"id":"my-agent","apiKey":"test-key","defaultModel":"b"}),
    )
    .await?;
    assert_eq!(status["state"], "connected");
    assert_eq!(status["version"], "fixture");
    assert_eq!(status["models"], json!(["a", "b"]));
    let check = app.rpc("providers.test", json!({"id":"my-agent"})).await?;
    assert_eq!(check["reply"], "Reply with ONLY the word OK.");
    let providers = app.rpc("providers.list", json!({})).await?;
    assert!(
        providers["providers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == "my-agent" && p["label"] == "Agent")
    );
    let states = app.rpc("providers.status", json!({})).await?;
    assert_eq!(states["providers"][5]["id"], "my-agent");
    app.command(StudioCommand::Member(MemberCommand::AutoFormTeam {
        room: "main".into(),
    }))
    .await?;
    let snapshot = app.rpc("control.snapshot", json!({})).await?;
    assert_eq!(snapshot["nodes"][0]["spec"]["company"], "studio");
    app.rpc("studio.command",json!({"domain":"member","payload":{
        "action":"add","room":"main","who":"extra","runtime":"my-agent","role":"analyst","model":"a"
    }})).await?;
    assert!(
        app.enabled_members("main")?
            .iter()
            .any(|m| m.who == "extra" && m.runtime == "my-agent")
    );
    let plane =
        rt_control::ControlPlane::new(dir.path().into(), Arc::new(rt_control::MockExecutor));
    let nodes = plane.resolve_nodes(&Default::default(), Some(vec!["my-agent:skeptic".into()]))?;
    assert_eq!(nodes[0].spec.runtime, "my-agent");
    assert_eq!(nodes[0].spec.model, "b");
    let adapter = app.providers.get("my-agent").unwrap();
    let req = Request {
        cwd: dir.path().into(),
        prompt: "hello ; $x {model}".into(),
        ..Default::default()
    };
    assert_eq!(
        adapter.invoke(req.clone(), Default::default()).await?,
        req.prompt
    );
    let private = Request { scratch: Some("/tmp/private".into()), ..req.clone() };
    let folders = adapter.invoke(private, Default::default()).await?;
    assert_eq!(folders, "/tmp/private,/tmp/private,/tmp/private");
    configure(
        &app,
        json!({"id":"my-agent","promptMode":"arg","args":["-m","{model}","ask={prompt}"]}),
    )
    .await?;
    assert_eq!(
        adapter.invoke(req.clone(), Default::default()).await?,
        "-m|b|ask=hello ; $x {model}|"
    );
    configure(
        &app,
        json!({"id":"my-agent","defaultModel":null,"args":["run","--model","{model}"]}),
    )
    .await?;
    assert_eq!(
        adapter.invoke(req, Default::default()).await?,
        "run|hello ; $x {model}|"
    );
    remove(&app, "my-agent").await?;
    assert!(app.enabled_members("main")?.is_empty());
    Ok(())
}

#[tokio::test]
async fn invalid_custom_settings_are_not_persisted() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    for id in [
        "codex",
        "oauth",
        "orca-session",
        "gemini",
        "x",
        "../bad",
        "Bad",
        "bad.dot",
    ] {
        assert!(
            configure(
                &app,
                json!({"id":id,"custom":true,"kind":"cli","binaryPath":"git","label":"Bad"})
            )
            .await
            .is_err()
        );
    }
    for key in [
        "PATH",
        "DYLD_LIBRARY_PATH",
        "LD_PRELOAD",
        "A",
        "KEY=VALUE",
        "lower",
        "NODE_OPTIONS",
    ] {
        assert!(configure(&app,json!({"id":"tool","custom":true,"kind":"cli","binaryPath":"git","label":"Tool","apiKeyEnv":key})).await.is_err());
    }
    assert!(
        app.rpc("providers.remove", json!({"id":"claude"}))
            .await
            .is_err()
    );
    assert!(!dir.path().join("providers.local.json").exists());
    Ok(())
}

#[tokio::test]
async fn required_fields_aliases_and_binary_lookup() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = isolated(dir.path()).await?;
    for invalid in [
        json!({"id":"tool","custom":true,"kind":"cli","binaryPath":"git"}),
        json!({"id":"tool","custom":true,"kind":"cli","label":"Git"}),
        json!({"id":"tool","custom":true,"kind":"http","label":"API"}),
        json!({"id":"tool","custom":true,"kind":"http","label":"API","baseUrl":"file:///tmp"}),
        json!({"id":"tool","custom":true,"kind":"unknown","label":"API"}),
    ] {
        assert!(configure(&app, invalid).await.is_err());
    }
    let missing=configure(&app,json!({"id":"tool","custom":true,"label":"Tool","kind":"cli","binaryPath":"rt-test-nonexistent-program"})).await?;
    assert_eq!(missing["state"], "not_installed");
    let status = configure(
        &app,
        json!({"id":"tool","binaryPath":"git","company":"Anthropic"}),
    )
    .await?;
    assert_eq!(status["state"], "connected");
    assert_eq!(status["promptMode"], "stdin");
    assert_eq!(
        app.providers.get("tool").unwrap().resolve_company(""),
        CompanyId::Anthropic
    );
    let cfg: rt_providers::config::ProviderConfig = serde_json::from_value(json!({
        "custom_models":["first"],"api_key_env":"MY_KEY","prompt_mode":"arg"
    }))?;
    assert_eq!(cfg.custom_models, ["first"]);
    assert_eq!(cfg.api_key_env.as_deref(), Some("MY_KEY"));
    assert_eq!(cfg.prompt_mode.as_deref(), Some("arg"));
    Ok(())
}
