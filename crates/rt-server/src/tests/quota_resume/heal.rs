//! Opening the delivery worktree from every state that an interruption or a user can leave.
use super::*;

/// A plan that waits for its review, with a clean worktree.
async fn paused() -> Result<(Fixture, Plan, GitRepo)> {
    let f = Fixture::pair().await?;
    f.script.limit("claude", "review", HOUR);
    let plan = f.start().await?;
    let git = GitRepo::new(&f.repo);
    Ok((f, plan, git))
}
fn text(path: &Path) -> &str {
    path.to_str().unwrap()
}
async fn branches(git: &GitRepo) -> Result<String> {
    git.command(&["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"]).await
}

#[tokio::test]
async fn every_interrupted_step_is_taken_up_again() -> Result<()> {
    for step in ["dirty", "detached", "moved", "missing", "elsewhere", "gitless", "folder", "clean"] {
        let (f, mut plan, git) = paused().await?;
        let before = branches(&git).await?;
        let home = f.tree(&plan);
        let tree = GitRepo::new(&home);
        let other = tempfile::tempdir()?;
        let old = other.path().join(home.file_name().unwrap());
        if !matches!(step, "missing" | "clean") {
            fs::write(home.join("mine"), "mine")?;
        }
        match step {
            "detached" => drop(tree.command(&["checkout", "--detach"]).await?),
            "moved" => {
                tree.command(&["checkout", "--detach"]).await?;
                git.command(&["worktree", "move", text(&home), text(&f.aside(&plan, 1))]).await?;
            }
            "missing" => fs::remove_dir_all(&home)?,
            "elsewhere" => {
                git.command(&["worktree", "move", text(&home), text(&old)]).await?;
                tree.command(&["--version"]).await.ok();
                GitRepo::new(&old).command(&["checkout", "--detach"]).await?;
            }
            "gitless" => fs::remove_file(home.join(".git"))?,
            "folder" => {
                git.command(&["worktree", "move", text(&home), text(&old)]).await?;
                fs::create_dir(&home)?;
                fs::write(home.join("mine"), "mine")?;
                fs::remove_file(old.join("mine"))?;
            }
            _ => {}
        }
        for _ in 0..2 {
            let ready = f.app.ready(&mut plan).await.map_err(|error| error.context(step))?;
            assert_eq!(ready, home.canonicalize()?);
            assert!(!home.join("mine").exists(), "{step}");
        }
        let kept = f.aside(&plan, 1).join("mine");
        if matches!(step, "missing" | "clean") {
            assert!(!kept.exists());
        } else {
            assert_eq!(fs::read_to_string(kept)?, "mine", "{step}");
        }
        assert!(!f.aside(&plan, 2).exists() && !old.exists(), "{step}");
        assert_eq!(branches(&git).await?, before);
        assert!(!plan.automation.log.join("").contains(text(f.dir.path())));
    }
    Ok(())
}

#[tokio::test]
async fn a_first_start_survives_without_its_branch() -> Result<()> {
    let (f, mut plan, git) = paused().await?;
    let name = plan.branch.as_ref().unwrap().name.clone();
    git.command(&["worktree", "remove", text(&f.tree(&plan))]).await?;
    git.command(&["branch", "-D", &name]).await?;
    f.app.ready(&mut plan).await?;
    assert!(branches(&git).await?.contains(&name));
    // Later on a missing branch means lost commits.
    git.command(&["worktree", "remove", text(&f.tree(&plan))]).await?;
    git.command(&["branch", "-D", &name]).await?;
    plan.branch.as_mut().unwrap().commit = "0".repeat(40);
    assert!(f.app.ready(&mut plan).await.unwrap_err().to_string().contains("交付分支不存在"));
    Ok(())
}

#[tokio::test]
async fn two_trees_of_one_name_are_both_kept() -> Result<()> {
    let (f, mut plan, git) = paused().await?;
    let home = f.tree(&plan);
    let other = tempfile::tempdir()?;
    let twin = other.path().join(home.file_name().unwrap());
    git.command(&["worktree", "add", "--detach", text(&twin), &plan.base]).await?;
    fs::write(home.join("first"), "1")?;
    fs::write(twin.join("second"), "2")?;
    f.app.ready(&mut plan).await?;
    let found = |name: &str| (1..=2).filter(|n| f.aside(&plan, *n).join(name).exists()).count();
    assert_eq!((found("first"), found("second")), (1, 1));
    Ok(())
}

#[tokio::test]
async fn worktrees_and_branches_of_the_user_stay() -> Result<()> {
    // Another branch in a folder that happens to have the name.
    let (f, mut plan, git) = paused().await?;
    let home = f.tree(&plan);
    let other = tempfile::tempdir()?;
    let named = other.path().join(home.file_name().unwrap());
    git.create_worktree(&named, "mine", &plan.base).await?;
    fs::write(named.join("mine"), "mine")?;
    f.app.ready(&mut plan).await?;
    assert!(named.join("mine").exists());

    // The delivery branch, checked out by the user.
    let name = plan.branch.as_ref().unwrap().name.clone();
    git.command(&["worktree", "remove", text(&home)]).await?;
    let own = other.path().join("own");
    git.command(&["worktree", "add", text(&own), &name]).await?;
    fs::write(own.join("mine"), "mine")?;
    let list = git.command(&["worktree", "list", "--porcelain"]).await?;
    let error = f.app.ready(&mut plan).await.unwrap_err().to_string();
    assert_eq!(error, "交付分支正被其他工作树使用");
    assert!(own.join("mine").exists());
    assert_eq!(git.command(&["worktree", "list", "--porcelain"]).await?, list);

    // A branch that moved on.
    let (f, mut plan, git) = paused().await?;
    let home = f.tree(&plan);
    fs::write(home.join("mine"), "mine")?;
    let tree = GitRepo::new(&home);
    tree.command(&["add", "-A"]).await?;
    let user = ["-c", "user.name=Test", "-c", "user.email=t@localhost"];
    tree.command(&[&user[..], &["commit", "-m", "user"]].concat()).await?;
    let before = branches(&git).await?;
    assert_eq!(f.app.ready(&mut plan).await.unwrap_err().to_string(), "交付分支已变化");
    assert_eq!(branches(&git).await?, before);
    assert!(home.join("mine").exists());
    Ok(())
}
