use super::{blind::SECRET, *};

async fn start(f: &Fixture, participants: &[&str]) -> Result<String> {
    let action = json!({"action":"start","room":f.room,"question":"缓存是否有效","participants":participants});
    let snapshot = f.app.rpc("studio.command", json!({"domain":"research","payload":action})).await?;
    Ok(snapshot["metadata"]["study"]["round"].as_str().unwrap().into())
}
async fn steer(f: &Fixture, action: &str, round: &str, member: &str) -> Result<Value> {
    let action = json!({"action":action,"room":f.room,"round":round,"member":member});
    f.app.rpc("studio.command", json!({"domain":"research","payload":action})).await
}
/// Returns the public state once no study runs in the room.
async fn settled(f: &Fixture) -> Result<Value> {
    timeout(Duration::from_secs(10), async {
        while f.app.studies.lock().contains_key(&f.room) {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await?;
    Ok(f.app.snapshot(&f.room, 0)?.metadata["study"].clone())
}
fn phases(f: &Fixture, round: &str) -> Result<Vec<String>> {
    Ok(f.app.board.list_reports(&f.room, Some(round))?.into_iter().map(|report| report.phase).collect())
}

#[tokio::test]
async fn restart_asks_only_the_missing_seat_and_leaks_nothing() -> Result<()> {
    let all = ["codex", "claude", "agy"];
    let mut f = Fixture::new(&all, json!([])).await?;
    f.script.limit("codex", "answer", SOON);
    let mut events = f.app.subscribe();
    let round = start(&f, &all).await?;
    let study = settled(&f).await?;
    let wait = f.wait();
    assert_eq!((wait.kind, &wait.target, wait.who.as_str()), (WaitKind::Study, &round, "codex"));
    assert_eq!((wait.stage.as_str(), wait.kept.as_slice()), ("answer", &["answers".to_string()][..]));
    assert_eq!((&study["submitted"], &study["total"], &study["phase"]), (&json!(2), &json!(3), &json!("answer")));
    let seat = study["seats"].as_array().unwrap().iter().find(|seat| seat["who"] == "codex").unwrap();
    assert_eq!((&seat["state"], &seat["submitted"]), (&json!("cooldown"), &json!(false)));
    assert!(seat["resetAtMs"].is_i64());

    let checkpoint = f.dir.path().join(format!("checkpoints/study/{}/{round}/study.json", f.room));
    assert!(fs::read_to_string(&checkpoint)?.contains(SECRET));
    let public = json!([f.app.snapshot(&f.room, 0)?, f.app.rooms()?]).to_string();
    assert!(!public.contains(SECRET) && !public.contains("private diagnostic"), "{public}");
    while let Ok(event) = events.try_recv() {
        assert!(!serde_json::to_string(&event)?.contains(SECRET));
    }
    assert!(phases(&f, &round)?.is_empty());

    // Tools can read the state, but only the user can go on or skip.
    let result = f.app.tool("wait_result", &json!({"room":f.room,"round":round})).await?;
    assert_eq!(result["status"], "waiting_quota");
    assert!(!result.to_string().contains(SECRET));
    for operation in ["retry", "skip"] {
        let args = json!({"room":f.room,"round":round,"operation":operation,"member":"codex"});
        assert!(f.app.tool("research_control", &args).await.unwrap_err().to_string().contains("只有用户"));
    }
    assert!(f.app.tool("research", &json!({"room":f.room,"body":"新问题"})).await.is_err());
    assert_eq!(f.wait(), wait);

    f.restart(&all)?;
    f.wake_one().await?;
    let study = settled(&f).await?;
    assert_eq!(study["phase"], "done", "{study}");
    assert_eq!((f.count("claude answer"), f.count("agy answer"), f.count("codex answer")), (1, 1, 2));
    let prompts = f.script.log.lock().clone();
    for (_, prompt) in prompts.iter().filter(|(call, _)| call.ends_with(" answer")) {
        assert!(!prompt.contains(SECRET));
    }
    assert_eq!(phases(&f, &round)?, ["answer", "review", "summary"]);
    assert!(f.no_wait() && !f.kept("study"));
    Ok(())
}

#[tokio::test]
async fn skipping_the_waiting_seats_moves_the_study_on() -> Result<()> {
    let all = ["codex", "claude", "agy"];
    let f = Fixture::new(&all, json!([])).await?;
    f.script.limit("codex", "answer", HOUR);
    f.script.limit("agy", "answer", HOUR);
    let round = start(&f, &all).await?;
    settled(&f).await?;
    assert!(steer(&f, "skip_seat", &round, "claude").await.is_err());
    steer(&f, "skip_seat", &round, "codex").await?;
    let study = settled(&f).await?;
    assert_eq!((study["phase"].clone(), f.wait().who), (json!("answer"), "agy".to_string()));
    assert_eq!(f.script.calls().len(), 3);

    steer(&f, "skip_seat", &round, "agy").await?;
    let study = settled(&f).await?;
    // The stage is complete now. The accounts still rest, so the next stage waits for them.
    assert_eq!((&study["published"], &study["incomplete"]), (&json!(["answer"]), &json!(true)));
    assert_eq!(f.wait().stage, "review");
    assert_eq!((f.count("claude review"), f.count("codex review")), (1, 0));
    Ok(())
}

#[tokio::test]
async fn cancelling_stops_running_calls_and_deletes_the_rest() -> Result<()> {
    let f = Fixture::pair().await?;
    f.script.limit("codex", "answer", HOUR);
    f.script.held.lock().push(("claude", "answer"));
    let round = start(&f, &["codex", "claude"]).await?;
    timeout(Duration::from_secs(5), f.script.entered.notified()).await?;
    assert!(f.kept("study"));
    // Another process cannot start a second study in the same room.
    let other = open(f.dir.path(), &["codex", "claude"], &f.script)?;
    assert!(other.state.study_lease(&f.room).is_err());
    steer(&f, "cancel", &round, "").await?;
    assert_eq!(settled(&f).await?["phase"], "cancelled");
    assert_eq!(f.count("claude stopped"), 1);
    assert!(f.no_wait() && !f.kept("study"));

    // The same while it only waits.
    f.script.held.lock().clear();
    f.app.state.wake_quota("codex/*", now())?;
    f.script.limit("codex", "answer", HOUR);
    let round = start(&f, &["codex", "claude"]).await?;
    settled(&f).await?;
    assert!(!f.no_wait());
    steer(&f, "cancel", &round, "").await?;
    assert_eq!(settled(&f).await?["phase"], "cancelled");
    assert!(f.no_wait() && !f.kept("study"));
    Ok(())
}

#[tokio::test]
async fn replacement_is_independent_and_has_its_own_label() -> Result<()> {
    let f = Fixture::new(&["codex", "claude", "agy"], json!([])).await?;
    let mut members = f.app.state.load_members(&f.room)?;
    let mut twin = members.iter().find(|m| m.runtime == "claude").unwrap().clone();
    twin.who = "twin".into();
    members.push(twin);
    f.app.state.save_members(&f.room, &members)?;
    f.script.limit("codex", "answer", HOUR);
    let round = start(&f, &["codex", "claude"]).await?;
    settled(&f).await?;
    for (member, reason) in [("claude", "已参与"), ("twin", "相同的模型")] {
        let error = f.hand_to(member).await.unwrap_err().to_string();
        assert!(error.contains(reason), "{member}: {error}");
        assert_eq!((f.wait().who.as_str(), f.wait().state), ("codex", WaitState::Waiting));
    }
    f.hand_to("agy").await?;
    let study = settled(&f).await?;
    assert_eq!(study["phase"], "done", "{study}");
    assert_eq!((f.count("claude answer"), f.count("codex answer"), f.count("agy answer")), (1, 1, 1));
    let answers = f.app.board.read_report_stage(&f.room, &round, "answer")?;
    let mut names: Vec<_> = answers.documents.iter().map(|doc| (doc.who.clone(), doc.label.clone())).collect();
    names.sort();
    // The roster starts with the better rated seat. Its former holder keeps the label.
    assert_eq!(names[0], ("agy".into(), "C".into()));
    assert!(names[1].0 == "claude" && names[1].1 != "C");
    assert!(f.no_wait());
    Ok(())
}

#[tokio::test]
async fn interrupted_study_goes_on_from_its_saved_answers() -> Result<()> {
    let mut f = Fixture::pair().await?;
    f.script.held.lock().push(("claude", "answer"));
    let round = start(&f, &["codex", "claude"]).await?;
    timeout(Duration::from_secs(5), async {
        while f.app.snapshot(&f.room, 0).unwrap().metadata["study"]["submitted"] != 1 {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await?;
    // Keep what a killed process would leave behind.
    let state = f.app.snapshot(&f.room, 0)?.metadata["study"].clone();
    let file = f.dir.path().join(format!("checkpoints/study/{}/{round}/study.json", f.room));
    let saved = fs::read(&file)?;
    steer(&f, "cancel", &round, "").await?;
    settled(&f).await?;
    f.restart(&["codex", "claude"])?;
    fs::create_dir_all(file.parent().unwrap())?;
    fs::write(&file, saved)?;
    f.app.state.save_study_state(&f.room, state)?;
    f.script.held.lock().clear();

    steer(&f, "retry_seat", &round, "claude").await?;
    assert_eq!(settled(&f).await?["phase"], "done");
    assert_eq!((f.count("codex answer"), f.count("claude answer")), (1, 2));
    Ok(())
}
