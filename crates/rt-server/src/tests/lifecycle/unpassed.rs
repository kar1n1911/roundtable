use super::*;

#[tokio::test]
async fn reruns_only_disputed_items_or_restarts_from_charter() -> Result<()> {
    let (dir, app, trace) = fixture()?;
    let mut base = idea(&app).await?;
    let parent = base["runId"].as_str().unwrap().to_owned();
    let method = "control.revise_stage";
    let mut args = json!({"runId":parent,"targetKind":"unpassed","targetId":"work_items"});
    assert_eq!(
        app.rpc(method, args.clone()).await.unwrap_err().to_string(),
        "没有未通过的工作项"
    );
    for i in [0, 2] {
        let status = &mut base["workItems"][i]["status"];
        let attempt = status["attempts"]
            .as_array_mut()
            .unwrap()
            .last_mut()
            .unwrap();
        attempt["review"]["verdict"] = json!("DISPUTE");
        attempt["review"]["critique"] = json!(format!("问题{i}"));
        attempt["outputMarkdown"] = json!(format!("原稿{i}"));
    }
    let path = dir.path().join(format!("control-runs/main/{parent}.json"));
    fs::write(&path, serde_json::to_vec(&base)?)?;
    for note in ["", "  留下证据  "] {
        trace.0.lock().clear();
        args["instruction"] = json!(note);
        let start = app.rpc(method, args.clone()).await?;
        assert_eq!(start["revisedTarget"], "unpassed:work_items");
        assert_eq!(start["parentRunId"], parent);
        assert_eq!(start["charter"]["status"]["phase"], "ExecutingWork");
        assert_eq!(start["delivery"]["status"]["phase"], "Pending");
        let done = finish(&app, "main", &start).await?;
        assert_eq!(done["proposals"], base["proposals"]);
        assert_eq!(done["rfc"], base["rfc"]);
        assert_eq!(done["workItems"][1], base["workItems"][1]);
        let calls = trace.0.lock();
        assert!(calls.iter().all(|(stage, id, _)| !matches!(
            stage,
            Stage::Proposal | Stage::Critique | Stage::Rfc
        ) && id != "wi-2"));
        for i in [0, 2] {
            let item = &start["workItems"][i];
            assert_eq!(item["meta"]["generation"], 2);
            assert_eq!(item["status"]["phase"], "Open");
            let contract = item["spec"]["contract"].as_str().unwrap();
            assert!(contract.contains(&format!("问题{i}")));
            assert_eq!(
                contract.contains("[用户修订要求]: 留下证据"),
                !note.is_empty()
            );
            let prompt = &calls
                .iter()
                .find(|c| c.0 == Stage::Work && c.1 == format!("wi-{}", i + 1))
                .unwrap()
                .2;
            assert!(prompt.contains(&format!("原稿{i}")));
            assert!(!prompt.contains(&format!("原稿{}", 2 - i)));
        }
        assert_eq!(calls.last().unwrap().0, Stage::Delivery);
    }
    assert_eq!(
        app.rpc("control.snapshot", json!({"runId":parent})).await?,
        base
    );
    base["charter"]["status"]["phase"] = json!("Failed");
    fs::write(path, serde_json::to_vec(&base)?)?;
    trace.0.lock().clear();
    let full = app
        .rpc(
            method,
            json!({"runId":parent,"targetKind":"charter","targetId":"goal","instruction":""}),
        )
        .await?;
    assert_eq!(
        full["charter"]["spec"]["goal"],
        base["charter"]["spec"]["goal"]
    );
    finish(&app, "main", &full).await?;
    for stage in [
        Stage::Proposal,
        Stage::Critique,
        Stage::Rfc,
        Stage::Work,
        Stage::Delivery,
    ] {
        assert!(trace.0.lock().iter().any(|c| c.0 == stage));
    }
    for (kind, id) in [
        ("proposal", "prop-codex"),
        ("rfc", "shared"),
        ("work_item", "wi-1"),
        ("delivery", "result"),
    ] {
        assert!(
            app.rpc(
                method,
                json!({"runId":parent,"targetKind":kind,"targetId":id,"instruction":" "})
            )
            .await
            .is_err()
        );
    }
    Ok(())
}

#[tokio::test]
async fn fallback_uses_one_custom_provider_in_two_roles() -> Result<()> {
    let (dir, app, _) = fixture()?;
    let parent = idea(&app).await?;
    let mut configs = json!({});
    for id in rt_providers::config::IDS {
        configs[id] = json!({"enabled":false});
    }
    configs["my-cli"] = json!({
        "custom":true,"kind":"cli","label":"Test","company":"Acme",
        "binaryPath":std::env::current_exe()?,"defaultModel":"model-a"
    });
    fs::write(
        dir.path().join("providers.local.json"),
        serde_json::to_vec(&configs)?,
    )?;
    let start = app
        .rpc(
            "control.revise_stage",
            json!({
                "targetKind":"charter","targetId":"goal","instruction":"保留兼容性"
            }),
        )
        .await?;
    assert_eq!(start["parentRunId"], parent["runId"]);
    assert_eq!(start["revisedTarget"], "charter:goal");
    assert!(
        start["charter"]["spec"]["goal"]
            .as_str()
            .unwrap()
            .contains("保留兼容性")
    );
    let done = finish(&app, "main", &start).await?;
    let nodes = done["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 2);
    for (node, role) in nodes.iter().zip(["architect", "skeptic"]) {
        assert_eq!(node["meta"]["name"], format!("my-cli-{role}"));
        assert_eq!(node["spec"]["model"], "model-a");
        assert_eq!(node["spec"]["company"], "acme");
    }
    Ok(())
}
