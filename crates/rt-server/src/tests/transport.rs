use super::*;

#[tokio::test]
async fn mcp_boundary() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let tools = mcp_stdio::handle(&app, json!({"id":1,"method":"tools/list"})).await;
    assert_eq!(tools["result"]["tools"].as_array().unwrap().len(), 11);
    for name in ["approve", "plan.approve", "fast_forward_merge", "studio.command"] {
        let message = json!({"id":"agent","method":"tools/call","params":{"name":name}});
        assert_eq!(mcp_stdio::handle(&app, message).await["error"]["code"], -32602);
    }
    assert!(
        app.tool("roundtable", &json!({"room":"main","who":"用户","op":"close","id":1})).await.is_err()
    );
    Ok(())
}
#[test]
fn config_preserves_user_settings() -> Result<()> {
    let home = tempfile::tempdir()?;
    std::fs::write(home.path().join(".claude.json"), r#"{"existing":true}"#)?;
    for target in ["claude", "codex", "cursor"] {
        config::targets(home.path(), Some(target), None)?;
        config::targets(home.path(), Some(target), None)?;
    }
    let raw = std::fs::read_to_string(home.path().join(".claude.json"))?;
    assert!(raw.contains("existing"));
    let codex = std::fs::read_to_string(home.path().join(".codex/config.toml"))?;
    let executable = std::env::current_exe()?;
    for relative in [".claude.json", ".cursor/mcp.json"] {
        let config: Value = serde_json::from_slice(&std::fs::read(home.path().join(relative))?)?;
        let entry = &config["mcpServers"]["roundtable"];
        assert_eq!(entry["command"], json!(executable));
        assert_eq!(entry["args"], json!(["mcp"]));
    }
    assert!(codex.contains(&format!("command = {}\nargs = [\"mcp\"]", json!(executable))));
    assert_eq!(codex.matches("[mcp_servers.roundtable]").count(), 1);
    Ok(())
}
#[tokio::test]
async fn http_and_sse() -> Result<()> {
    use tokio::{
        io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
        net::{TcpListener, TcpStream},
    };
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let root = dir.path().join("ui");
    std::fs::create_dir_all(root.join("assets"))?;
    std::fs::write(root.join("index.html"), "首页")?;
    let server = tokio::spawn(http_rpc::listen(listener, app.clone(), root));
    let mut events = TcpStream::connect(address).await?;
    events.write_all(b"GET /api/events HTTP/1.1\r\nHost: localhost\r\n\r\n").await?;
    let mut stream = BufReader::new(events).lines();
    while stream.next_line().await?.is_some_and(|line| !line.is_empty()) {}
    let payload=json!({"method":"studio.command","params":{"domain":"discussion","payload":{"action":"say","room":"main","body":"你好"}}}).to_string();
    let post = format!(
        "POST /api/rpc HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{payload}",
        payload.len()
    );
    for (request, expected) in [
        (post, "你好".to_string()),
        ("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n".into(), "首页".into()),
        ("GET /api/health HTTP/1.1\r\nHost: localhost\r\n\r\n".into(), env!("CARGO_PKG_VERSION").into()),
    ] {
        let mut socket = TcpStream::connect(address).await?;
        socket.write_all(request.as_bytes()).await?;
        let mut body = String::new();
        socket.read_to_string(&mut body).await?;
        assert!(body.contains(&expected), "{body}");
    }
    assert_eq!(timeout(Duration::from_secs(2), stream.next_line()).await??.unwrap(), "event: room.updated");
    assert!(app.state.lease()?.is_some());
    server.abort();
    assert!(server.await.unwrap_err().is_cancelled());
    assert!(app.state.lease()?.is_none());
    Ok(())
}

#[tokio::test]
async fn mcp_permission_is_a_precondition_for_recovery() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    app.state.set_room_permission("lab", WorkspacePermission::Workspace)?;
    app.state.save_study_state("lab", json!({"round":"r2","phase":"review"}))?;
    let request = |permission: Value| {
        json!({
            "id":1,"method":"tools/call","params":{"name":"research_control",
            "arguments":{"room":"lab","round":"r2","operation":"cancel","permission":permission}}
        })
    };
    for invalid in [json!("read"), json!("full"), json!("unknown"), json!(false)] {
        assert_eq!(mcp_stdio::handle(&app, request(invalid)).await["result"]["isError"], true);
        assert_eq!(app.snapshot("lab", 0)?.active_study_phase, Some(StudyPhase::Review));
    }
    let reply = mcp_stdio::handle(&app, request(json!("workspace"))).await;
    assert_eq!(reply["result"]["isError"], false);
    assert_eq!(app.snapshot("lab", 0)?.active_study_phase, None);
    assert_eq!(app.state.get_room_permission("lab")?, WorkspacePermission::Workspace);
    Ok(())
}

#[tokio::test]
async fn permission_checked_before_board_writes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let mut args = json!({"room":"main","op":"say","who":"agent","body":"hello","permission":"full"});
    assert!(app.tool("roundtable", &args).await.is_err());
    assert!(app.snapshot("main", 0)?.events.is_empty());
    args["permission"] = Value::Null;
    app.tool("roundtable", &args).await?;
    assert_eq!(app.snapshot("main", 0)?.events.len(), 1);
    Ok(())
}

#[tokio::test]
async fn material_selection_limits() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let mut paths = Vec::new();
    for index in 0..6 {
        let path = dir.path().join(format!("{index}.md"));
        std::fs::write(&path, "文".repeat(16000))?;
        paths.push(path);
    }
    let request = |paths: Value| app.rpc("materials.extract", json!({"paths": paths}));
    assert!(request(json!(paths)).await.unwrap_err().to_string().contains("192 KiB"));
    assert!(request(json!([paths[0], paths[1]])).await.is_ok());
    assert!(request(json!([paths[0], paths[0]])).await.is_err());
    assert!(request(json!(vec![&paths[0]; 7])).await.unwrap_err().to_string().contains("6 份"));
    assert!(request(json!(["relative.md"])).await.is_err());
    std::fs::File::create(&paths[0])?.set_len(6 * 1024 * 1024 + 1)?;
    assert!(request(json!([paths[0]])).await.is_err());
    Ok(())
}
