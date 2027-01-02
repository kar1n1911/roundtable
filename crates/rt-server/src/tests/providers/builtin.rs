use super::*;
#[tokio::test]
async fn local_configuration_auth_and_completion() -> Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let base = format!("http://{}/custom/v1", listener.local_addr()?);
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let server = tokio::spawn(async move {
        for (index, route) in [
            "models",
            "models",
            "chat/completions",
            "models",
            "models",
            "models",
        ]
        .iter()
        .enumerate()
        {
            let mut client = BufReader::new(listener.accept().await?.0);
            let mut line = String::new();
            client.read_line(&mut line).await?;
            assert!(line.contains(&format!(" /custom/v1/{route} ")));
            let mut headers = String::new();
            let mut length = 0;
            loop {
                line.clear();
                if client.read_line(&mut line).await? == 0 || line == "\r\n" {
                    break;
                }
                if let Some(size) = line.to_lowercase().strip_prefix("content-length: ") {
                    length = size.trim().parse()?
                }
                headers.push_str(&line);
            }
            assert_eq!(
                headers
                    .to_lowercase()
                    .contains("authorization: bearer sk-test-abcd"),
                index != 5
            );
            let body = if index == 2 {
                let mut bytes = vec![0; length];
                client.read_exact(&mut bytes).await?;
                let request: Value = serde_json::from_slice(&bytes)?;
                assert_eq!(request["model"], "visible");
                assert_eq!(
                    request["messages"][0]["content"],
                    "Reply with ONLY the word OK."
                );
                json!({"choices":[{"message":{"content":"OK"}}]})
            } else if index >= 3 {
                json!({"data":[]})
            } else {
                json!({"data":[{"id":"visible"},{"id":"hidden"}]})
            }
            .to_string();
            client.get_mut().write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await?;
        }
        Ok::<_, anyhow::Error>(())
    });
    let status=configure(&app,json!({"id":"local","baseUrl":base,"apiKey":"sk-test-abcd","defaultModel":"visible","disabledModels":["hidden"]})).await?;
    assert_eq!(status["endpoint"], base);
    assert_eq!(status["state"], "connected");
    assert_eq!(status["models"], json!(["visible", "hidden"]));
    assert_eq!(status["maskedApiKey"], "sk-••••abcd");
    assert!(!status.to_string().contains("sk-test-abcd"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            dir.path()
                .join("providers.local.json")
                .metadata()?
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
    let other = AppService::open(dir.path())?;
    let models = other
        .rpc("providers.models", json!({"provider":"local"}))
        .await?;
    assert_eq!(models["ids"], json!(["visible"]));
    let test = other
        .rpc("providers.test", json!({"id":"local","model":null}))
        .await?;
    assert_eq!(test["reply"], "OK");
    assert_eq!(test["ok"], true);
    assert!(test["error"].is_null() && test["latencyMs"].is_u64());
    let cleared = configure(&app, json!({"id":"local","defaultModel":null})).await?;
    assert_eq!(cleared["hasApiKey"], true);
    let test = app.rpc("providers.test", json!({"id":"local"})).await?;
    assert_eq!(test["ok"], true);
    assert!(test["reply"].as_str().unwrap().contains('0'));
    let cleared = configure(&app, json!({"id":"local","clearApiKey":true})).await?;
    assert!(cleared["maskedApiKey"].is_null());
    assert_eq!(cleared["hasApiKey"], false);
    server.await??;
    let test = app.rpc("providers.test", json!({"id":"local"})).await?;
    assert_eq!(test["ok"], false);
    assert!(test["error"].is_string());
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn cli_status_auto_team_and_control_nodes() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let bin = dir.path().join("cli fixture");
    std::fs::write(
        &bin,
        r#"#!/bin/sh
case "$1" in
 --version) printf '\nfixture 1.0\n';;
 auth) echo '{"loggedIn":true,"email":"test@example.org","authMethod":"claude.ai","subscriptionType":"pro","loginExpiresAt":"tomorrow"}';;
 login) echo 'Logged in using ChatGPT' >&2;;
 models) echo 'gemini-demo';;
 *)
 cat >/dev/null
 case "$*" in
   *--ephemeral*--model*custom*) test "$OPENAI_API_KEY" = "test-key-codex" || exit 1;;
   *--no-session-persistence*) test "$ANTHROPIC_API_KEY" = "test-key-claude" || exit 1;;
   *--sandbox*) test "$GEMINI_API_KEY" = "test-key-agy" || exit 1;;
   *) exit 2;;
 esac
 echo OK;;
esac
"#,
    )?;
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o700))?;
    configure(&app, json!({"id":"local","enabled":false})).await?;
    for id in ["codex", "claude", "agy"] {
        configure(&app, json!({"id":id,"binaryPath":bin})).await?;
    }
    let oauth = dir.path().join("oauth");
    std::fs::create_dir_all(&oauth)?;
    std::fs::write(
        oauth.join("session.json"),
        json!({"access_token":"fake","expires":chrono::Utc::now().timestamp_millis()+60000})
            .to_string(),
    )?;
    let response = app.rpc("providers.status", json!({})).await?;
    let list = response["providers"].as_array().unwrap();
    assert_eq!(list.len(), 5);
    let get = |id: &str| list.iter().find(|p| p["id"] == id).unwrap();
    for id in ["claude", "codex", "agy"] {
        assert_eq!(get(id)["version"], "fixture 1.0");
        assert_eq!(get(id)["state"], "connected");
        assert_eq!(get(id)["binaryPath"], json!(bin));
    }
    assert_eq!(get("claude")["account"], "test@example.org");
    assert_eq!(get("claude")["authMethod"], "claude.ai (pro)");
    assert_eq!(get("claude")["defaultModel"], "claude-opus-5-6");
    assert_eq!(get("codex")["defaultModel"], "gpt-6.3-astra");
    assert_eq!(get("codex")["authMethod"], "ChatGPT");
    assert_eq!(get("agy")["models"], json!(["gemini-demo"]));
    assert_eq!(get("chatgpt")["authenticated"], true);
    assert!(get("chatgpt")["expiresAt"].is_string());
    for id in ["claude", "codex", "agy"] {
        let key = format!("test-key-{id}");
        let status = configure(&app, json!({"id":id,"apiKey":key,"defaultModel":"custom"})).await?;
        assert!(!status.to_string().contains(&key));
        let result = app.rpc("providers.test", json!({"id":id})).await?;
        assert_eq!(result["reply"], "OK", "{result}");
    }
    for id in ["agy", "chatgpt", "claude"] {
        let off = configure(&app, json!({"id":id,"enabled":false})).await?;
        assert_eq!(off["state"], "disabled");
        assert!(!app.providers.get(id).unwrap().discover().await?);
        assert_eq!(
            app.rpc("providers.test", json!({"id":id})).await?["ok"],
            false
        );
    }
    let run = app.rpc("control.snapshot", json!({})).await?;
    assert_eq!(run["nodes"].as_array().unwrap().len(), 1);
    assert_eq!(run["nodes"][0]["spec"]["model"], "custom");
    app.command(StudioCommand::Member(MemberCommand::AutoFormTeam {
        room: "main".into(),
    }))
    .await?;
    let members = app.state.load_members("main")?;
    assert!(
        !members.is_empty()
            && members
                .iter()
                .all(|m| m.runtime == "codex" && m.model == "custom")
    );
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn status_requests_share_probes_until_forced_or_files_change() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir()?;
    let app = isolated(dir.path()).await?;
    let tool = dir.path().join("count");
    std::fs::write(&tool, "#!/bin/sh\necho call >> \"$0.calls\"\necho v1\n")?;
    std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o700))?;
    configure(&app,json!({"id":"probe","label":"Probe","custom":true,"kind":"cli","binaryPath":tool})).await?;
    let count = || std::fs::read_to_string(tool.with_extension("calls")).unwrap().lines().count();
    let baseline = count();
    let poll = || app.rpc("providers.status",json!({}));
    let (a,b) = tokio::try_join!(poll(),poll())?;
    assert_eq!(a,b);
    assert_eq!(poll().await?,a);
    assert_eq!(count(),baseline+1);
    app.rpc("providers.status",json!({"force":true})).await?;
    assert_eq!(count(),baseline+2);
    std::fs::create_dir_all(dir.path().join("oauth"))?;
    std::fs::write(dir.path().join("oauth/session.json"),"{}")?;
    poll().await?;
    assert_eq!(count(),baseline+3);
    configure(&app,json!({"id":"probe","enabled":false})).await?;
    assert_eq!(poll().await?["providers"][5]["state"],"disabled");
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn codex_gets_a_private_folder_and_no_new_settings() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir()?;
    let app = AppService::open(dir.path())?;
    let bin = dir.path().join("codex-fixture");
    let script = "#!/bin/sh\n[ \"$1\" = --version ] && { echo fixture; exit; }\n\
        [ \"$1\" = login ] && { echo 'Logged in using ChatGPT' >&2; exit; }\n\
        cat >/dev/null\nprintf '%s|' \"$TMPDIR\" \"$TMP\" \"$TEMP\" \"$@\"\n";
    std::fs::write(&bin, script)?;
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o700))?;
    configure(&app, json!({"id":"codex","binaryPath":bin})).await?;
    let request = Request {
        cwd: dir.path().into(),
        prompt: "x".into(),
        permission: WorkspacePermission::Workspace,
        scratch: Some("/tmp/private".into()),
        ..Default::default()
    };
    let text = app.providers.get("codex").unwrap().invoke(request, Default::default()).await?;
    assert!(text.starts_with("/tmp/private|/tmp/private|/tmp/private|exec|"), "{text}");
    assert!(text.contains("|-s|workspace-write|"), "{text}");
    let words: Vec<_> = text.split('|').collect();
    let settings = words.windows(2).filter(|pair| pair[0] == "-c").map(|pair| pair[1]);
    assert!(settings.into_iter().all(|value| value.starts_with("model_reasoning_effort=")), "{text}");
    Ok(())
}
