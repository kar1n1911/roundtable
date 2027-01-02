//! A large plan that an older version left half done, with its worktree in another temporary folder.
use super::*;

const DONE: usize = 21;
const TEST: &str = "tests/routing.test.rs";

fn tasks() -> Value {
    let mut tasks: Vec<_> = (1..=DONE).map(|n| task(&format!("m{n}"), &format!("src/m{n}.rs"))).collect();
    tasks.push(json!({"id":"test-routing","title":"test-routing","acceptance":"完成","inputs":[],
        "files":[TEST],"deps":["m21"]}));
    tasks.push(json!({"id":"docs","title":"docs","acceptance":"完成","files":["docs.md"],"deps":["test-routing"]}));
    json!(tasks)
}

#[tokio::test]
async fn one_click_finishes_what_an_older_version_left() -> Result<()> {
    let mut f = Fixture::new(&["codex", "claude"], tasks()).await?;
    f.generate(false).await?;
    let draft = f.app.load_plan(&f.room)?;
    assert_eq!(draft.spec.tasks.len(), 23);
    let git = GitRepo::new(&f.repo);
    let id = uuid::Uuid::new_v4();
    let name = format!("roundtable/{id}");
    let elsewhere = tempfile::tempdir()?;
    let old = elsewhere.path().join(format!("roundtable-{id}"));
    git.create_worktree(&old, &name, &draft.base).await?;
    let tree = GitRepo::new(&old);
    fs::create_dir(old.join("src"))?;
    for n in 1..=DONE {
        fs::write(old.join(format!("src/m{n}.rs")), format!("source {n}"))?;
        tree.command(&["add", "-A"]).await?;
        let user = ["-c", "user.name=Test", "-c", "user.email=t@localhost"];
        tree.command(&[&user[..], &["commit", "-m", "task"]].concat()).await?;
    }
    let tip = tree.snapshot_head().await?;
    let (modified, untracked) = (b"changed \xff\r\n".as_slice(), b"\0half a test".as_slice());
    fs::create_dir(old.join("tests"))?;
    fs::write(old.join("src/m1.rs"), modified)?;
    fs::write(old.join(TEST), untracked)?;

    let mut plan = json!(draft);
    plan["status"] = json!("blocked");
    plan["error"] = json!("工作树已变化");
    plan["branch"] = json!({"name":name,"commit":tip,"state":"building","target":draft.target});
    let mut rows: Vec<_> = (1..=DONE)
        .map(|n| {
            json!({"id":format!("m{n}"),"state":"integrated","attempt":1,"notes":[],
                "worker":"codex","attempts":[{"attempt":1,"state":"integrated","calls":2}]})
        })
        .collect();
    rows.push(json!({"id":"test-routing","state":"working","attempt":1,"notes":[],
        "attempts":[{"attempt":1,"state":"failed","kind":"implementation","error":"没有交付修改"}]}));
    plan["tasks"] = json!(rows);
    plan["automation"].as_object_mut().unwrap().remove("fullContext");
    f.app.state.save_plan_state(&f.room, &plan)?;
    f.restart(&["codex", "claude"])?;

    f.script.log.lock().clear();
    f.script.on(|_, stage, r| {
        for n in [1, DONE] {
            let text = fs::read_to_string(r.cwd.join(format!("src/m{n}.rs")));
            assert_eq!(text.unwrap(), format!("source {n}"), "{stage}");
        }
        None
    });
    let done = f.approve(false).await?;
    assert_eq!(done.status, "done", "{}", done.error);
    let calls = f.script.calls();
    assert_eq!(calls.len(), 4, "{calls:?}");
    for (prompt, id) in f.script.log.lock().iter().map(|(_, prompt)| prompt).zip([
        "test-routing",
        "test-routing",
        "docs",
        "docs",
    ]) {
        assert!(prompt.contains(&format!(r#""id":"{id}""#)), "{prompt}");
    }
    assert_eq!(json!(done.tasks[..DONE]), json!(rows[..DONE]));
    assert_eq!(done.tasks[DONE]["attempts"].as_array().unwrap().len(), 2);
    assert_eq!(done.automation.repairs_used, 1);
    assert!(done.automation.full_context);

    let aside = f.aside(&done, 1);
    assert_eq!(fs::read(aside.join("src/m1.rs"))?, modified);
    assert_eq!(fs::read(aside.join(TEST))?, untracked);
    assert!(!old.exists() && !f.tree(&done).exists());
    assert!(f.file(&done, TEST).await?.chars().all(|c| c.is_ascii_lowercase()));
    assert_eq!(f.file(&done, "src/m1.rs").await?, "source 1");

    assert_eq!((done.version, &done.spec_hash, &done.base), (draft.version, &draft.spec_hash, &draft.base));
    let branch = done.branch.unwrap();
    assert_eq!((branch.name.as_str(), branch.state.as_str()), (name.as_str(), "open"));
    let count = git.command(&["rev-list", "--count", &format!("{tip}..{name}")]).await?;
    assert_eq!(count, "2");
    assert_eq!(git.snapshot_head().await?, draft.base);
    assert!(git.command(&["status", "--porcelain"]).await?.is_empty());
    let shown = &f.app.snapshot(&f.room, 0)?.metadata["plan"]["automation"];
    assert!(shown.is_object() && shown["fullContext"].is_null());
    assert!(!done.automation.log.join("").contains(elsewhere.path().to_str().unwrap()));
    Ok(())
}
