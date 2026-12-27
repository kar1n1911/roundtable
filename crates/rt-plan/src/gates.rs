use rt_infra::{Result, bail, ensure, process::run};
use rt_protocol::*;
use std::{path::Path, time::Duration};
use tokio_util::sync::CancellationToken;
pub fn command(runner: &str) -> Result<(&'static str, Vec<String>)> {
    let (program, args) = match runner {
        "node" => ("node", "--test"),
        "npm" => ("npm", "test"),
        "python" => ("python", "-m unittest discover"),
        "cargo" => ("cargo", "test --workspace --offline"),
        "go" => ("go", "test ./..."),
        _ => bail!("不支持的测试命令"),
    };
    Ok((program, args.split_whitespace().map(String::from).collect()))
}
pub async fn test(root: &Path, runner: &str, cancel: &CancellationToken) -> Result<()> {
    let (program, args) = command(runner)?;
    let output = run(program, &args, root, "", Duration::from_secs(600), cancel).await?;
    ensure!(output.status.success(), "{runner} 测试未通过");
    Ok(())
}
pub async fn contracts(
    root: &Path,
    checks: &[ContractCheck],
    before: bool,
    cancel: &CancellationToken,
) -> Result<()> {
    for check in checks {
        let dir = root.join(".roundtable-checks");
        std::fs::create_dir(&dir)?;
        let path = dir.join("check.mjs");
        std::fs::write(&path, &check.script)?;
        let file = ".roundtable-checks/check.mjs".to_string();
        let syntax =
            run("node", &["--check".into(), file.clone()], root, "", Duration::from_secs(20), cancel)
                .await?;
        ensure!(syntax.status.success(), "检查脚本语法错误");
        let output = run("node", &[file], root, "", Duration::from_secs(300), cancel).await?;
        std::fs::remove_dir_all(dir)?;
        let expect_pass = !before || check.expect == CheckExpectation::Keep;
        ensure!(
            output.status.code().is_some() && output.status.success() == expect_pass,
            "契约检查未通过 {}",
            check.name
        );
    }
    Ok(())
}
