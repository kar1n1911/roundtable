use rt_infra::{Result, ensure, git::GitRepo};
use serde_json::{Value, json};
pub async fn inspect(git: &GitRepo, branch: &str, base: &str, head: &str) -> Result<Value> {
    let patch = git.unified_diff(base, head).await?;
    let summary = git.command(&["diff", "--numstat", "--no-renames", "-z", base, head, "--"]).await?;
    let files: Vec<_> = summary
        .split_terminator('\0')
        .filter_map(|line| {
            let mut columns = line.splitn(3, '\t');
            let added = columns.next()?.parse::<u64>().unwrap_or_default();
            let removed = columns.next()?.parse::<u64>().unwrap_or_default();
            let path = columns.next()?;
            Some(json!({"path":path,"added":added,"removed":removed}))
        })
        .collect();
    Ok(json!({"branch":branch,"patch":patch,"files":files}))
}
pub async fn merge(git: &GitRepo, target: &str, base: &str, branch: &str, commit: &str) -> Result<()> {
    ensure!(
        !target.is_empty() && git.command(&["branch", "--show-current"]).await? == target,
        "接收分支变化"
    );
    ensure!(git.snapshot_head().await? == base, "基线已变化");
    ensure!(
        git.command(&["rev-parse", "--verify", &format!("refs/heads/{branch}")]).await? == commit,
        "交付提交变化"
    );
    ensure!(git.command(&["status", "--porcelain"]).await?.is_empty(), "工作区不干净");
    git.fast_forward_branch(commit).await
}
