//! What members can read, where they work, and reviewers that do not only read.
use super::*;

const READABLE: &str = "包含可以读取的项目源码";

#[tokio::test]
async fn members_work_in_private_folders_with_all_sources() -> Result<()> {
    let f = Fixture::pair().await?;
    f.commit("lib.rs").await?;
    f.commit(".env.local").await?;
    let scratch = f.dir.path().canonicalize()?.join("scratch");
    f.script.on(move |_, stage, r| {
        if matches!(stage, "work" | "review") {
            let call = r.cwd.parent().unwrap();
            assert_eq!(call.parent().unwrap(), scratch);
            assert_eq!(r.scratch.as_deref(), Some(call.join("tmp").as_path()));
            assert!(call.join("tmp").is_dir());
            assert_eq!(fs::read_to_string(r.cwd.join("lib.rs")).unwrap(), "new");
            assert!(!r.cwd.join(".env.local").exists() && !r.cwd.join(".git").exists());
        } else {
            assert!(r.scratch.is_none());
        }
        None
    });
    let done = f.start().await?;
    assert_eq!(done.status, "done", "{}", done.error);
    assert!(f.script.prompt("codex work").contains(READABLE));
    assert!(f.script.prompt("claude review").contains("改动的文件：a.rs"));
    let left = fs::read_dir(f.dir.path().join("scratch"))?.count();
    assert_eq!(left, 0);
    Ok(())
}

#[tokio::test]
async fn old_approvals_stay_narrow_until_the_user_clicks() -> Result<()> {
    for stage in ["work", "review"] {
        let f = Fixture::pair().await?;
        f.commit("lib.rs").await?;
        let who = if stage == "work" { "codex" } else { "claude" };
        *f.script.partial.lock() = vec![("a.rs", "half ")];
        for _ in 0..2 {
            f.script.limit(who, stage, SOON);
        }
        let mut old = json!(f.start().await?);
        old["automation"].as_object_mut().unwrap().remove("fullContext");
        f.app.state.save_plan_state(&f.room, &old)?;
        let seen = Arc::new(parking_lot::Mutex::new(vec![]));
        let log = seen.clone();
        f.script.on(move |_, _, r| {
            log.lock().push(r.cwd.join("lib.rs").exists());
            None
        });
        f.script.log.lock().clear();
        let waiting = f.wake().await?;
        assert_eq!(waiting.status, "stopped", "{}", waiting.error);
        assert!(!waiting.automation.full_context);
        // The checkpoint of the first run is still good, so a finished draft only needs its review.
        assert_eq!(f.script.calls(), [format!("{who} {stage}")]);
        assert!(!f.script.log.lock()[0].1.contains(READABLE));
        sleep(Duration::from_millis(60)).await;
        let done = f.approve(false).await?;
        assert_eq!(done.status, "done", "{}", done.error);
        assert!(done.automation.full_context);
        let seen = seen.lock().clone();
        assert!(!seen[0] && seen[1..].iter().all(|full| *full), "{seen:?}");
        let text = if stage == "work" { "half codex" } else { "codex" };
        assert_eq!(f.file(&done, "a.rs").await?, text);
    }
    Ok(())
}

#[tokio::test]
async fn reviewers_that_write_are_replaced_once() -> Result<()> {
    for (writers, status) in [(1, "done"), (2, "blocked")] {
        let f = Fixture::new(&["codex", "claude", "agy"], json!([task("one", "a.rs")])).await?;
        f.commit("lib.rs").await?;
        let reviews = Arc::new(parking_lot::Mutex::new(vec![]));
        let log = reviews.clone();
        f.script.on(move |who, stage, r| {
            if stage == "review" {
                // The second reviewer sees nothing of what the first one did.
                assert_eq!(fs::read_to_string(r.cwd.join("lib.rs")).unwrap(), "new");
                assert!(r.cwd.join("a.rs").exists());
                let mut log = log.lock();
                log.push(who.to_string());
                if log.len() <= writers {
                    fs::write(r.cwd.join("lib.rs"), "better").unwrap();
                }
            }
            None
        });
        let plan = f.start().await?;
        assert_eq!(plan.status, status, "{}", plan.error);
        let reviews = reviews.lock().clone();
        assert_eq!(reviews.len(), 2);
        assert_ne!(reviews[0], reviews[1]);
        let work = plan.tasks[0]["attempts"][0]["work"].as_array().unwrap();
        let verdicts = work.iter().filter(|call| call["kind"] == "review" && !call["verdict"].is_null());
        assert_eq!(verdicts.count(), 2 - writers);
        if status == "done" {
            assert_eq!(f.file(&plan, "lib.rs").await?, "new");
        } else {
            assert_eq!(plan.error, "复核者改动了项目副本");
            assert_eq!(plan.automation.repairs_used, 0);
        }
    }
    Ok(())
}
