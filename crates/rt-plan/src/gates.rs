use rt_infra::{Result, bail, process::run};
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
use crate::{
    failure::{Failure, Kind, clean},
    sandbox::Sandbox,
};
use rt_providers::config::Configs;
use std::process::Output;

fn log(out: &Output, configs: &Configs) -> String {
    clean(
        configs,
        format!(
            "{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        ),
    )
}
fn missing(s: &str) -> bool {
    let s = s.to_lowercase();
    [
        "cannot find module",
        "cannot find package",
        "modulenotfounderror",
        "no module named",
        "command not found",
        "sh: not found",
        "no matching package named",
        "could not find java",
        "cannot find crate",
        "not found in the offline",
        "module_not_found",
        ": not found",
    ]
    .iter()
    .any(|x| s.contains(x))
}
pub async fn test(root: &Path, runner: &str, cancel: &CancellationToken) -> Result<()> {
    project(root, runner, cancel, &Configs::new()).await
}
pub(crate) fn has_test(root: &Path) -> Result<bool> {
    let file = root.join("package.json");
    if !file.try_exists()? {
        return Ok(false);
    }
    let data: serde_json::Value = serde_json::from_slice(&std::fs::read(file)?)?;
    Ok(data["scripts"]["test"]
        .as_str()
        .is_some_and(|s| !s.trim().is_empty()))
}
pub async fn project(root: &Path, runner: &str, cancel: &CancellationToken, configs: &Configs) -> Result<()> {
    if runner == "npm" && !has_test(root)? {
        return Ok(());
    }
    let (program, args) = command(runner)?;
    let out = run(program, &args, root, "", Duration::from_secs(600), cancel)
        .await
        .map_err(|e| Failure(Kind::Environment, format!("{runner} 无法运行：{e}")))?;
    if !out.status.success() {
        let text = log(&out, configs);
        let kind = if missing(&text) || out.status.code().is_none() {
            Kind::Environment
        } else {
            Kind::Test
        };
        return Err(Failure(kind, format!("{runner} 测试未通过\n{text}")).into());
    }
    Ok(())
}
pub async fn syntax(script: &str, cancel: &CancellationToken, configs: &Configs) -> Result<()> {
    let out = run(
        "node",
        &["--check".into(), "--input-type=module".into()],
        &std::env::temp_dir(),
        script,
        Duration::from_secs(20),
        cancel,
    )
    .await
    .map_err(|e| Failure(Kind::Environment, format!("Node 无法运行：{e}")))?;
    if !out.status.success() {
        return Err(Failure(Kind::Defect, format!("检查脚本语法错误：{}", log(&out, configs))).into());
    }
    Ok(())
}
pub async fn contracts(
    root: &Path,
    checks: &[ContractCheck],
    before: bool,
    cancel: &CancellationToken,
) -> Result<()> {
    check(root, checks, before, cancel, &Configs::new()).await
}
pub async fn check(
    root: &Path,
    checks: &[ContractCheck],
    before: bool,
    cancel: &CancellationToken,
    configs: &Configs,
) -> Result<()> {
    for check in checks {
        syntax(&check.script, cancel, configs).await?;
        let dir = root.join(".roundtable-checks");
        std::fs::create_dir(&dir)?;
        std::fs::write(dir.join("check.mjs"), &check.script)?;
        let out = run(
            "node",
            &[".roundtable-checks/check.mjs".into()],
            root,
            "",
            Duration::from_secs(300),
            cancel,
        )
        .await?;
        std::fs::remove_dir_all(dir)?;
        let text = log(&out, configs);
        if !out.status.success() && missing(&text) {
            return Err(Failure(Kind::Environment, format!("检查缺少依赖：{text}")).into());
        }
        let expected = !before || check.expect == CheckExpectation::Keep;
        if out.status.code().is_none() || out.status.success() != expected {
            let kind = if before { Kind::Defect } else { Kind::Check };
            return Err(Failure(kind, format!("契约检查未通过 {}\n{text}", check.name)).into());
        }
    }
    Ok(())
}

pub async fn baseline(
    root: &Path,
    runner: &str,
    configs: &Configs,
    cancel: &CancellationToken,
) -> Result<()> {
    let tracked = rt_infra::git::GitRepo::new(root).list_tracked_files().await?;
    let copy = Sandbox::export(
        root,
        tracked
            .iter()
            .filter(|p| crate::schema::safe_path(root, p).is_ok()),
    )?;
    project(&copy.root, runner, cancel, configs).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn logs_keep_tail_and_mask_configured_keys() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let cfg: Configs = serde_json::from_value(serde_json::json!({"local":{"apiKey":"test-secret"}}))?;
        let check = ContractCheck {
            name: "example".into(),
            expect: CheckExpectation::Keep,
            script: "console.log('x'.repeat(12000));console.error('test-secret tail');process.exit(1)".into(),
        };
        let e = check_error(dir.path(), &cfg, check).await;
        assert!(e.contains("tail") && !e.contains("test-secret") && e.len() < 8300);
        Ok(())
    }
    async fn check_error(root: &Path, cfg: &Configs, c: ContractCheck) -> String {
        check(root, &[c], false, &CancellationToken::new(), cfg)
            .await
            .unwrap_err()
            .to_string()
    }
    #[tokio::test]
    async fn no_script_and_missing_module_are_distinct() -> Result<()> {
        let dir = tempfile::tempdir()?;
        std::fs::write(dir.path().join("package.json"), "{}")?;
        test(dir.path(), "npm", &CancellationToken::new()).await?;
        std::fs::write(
            dir.path().join("sample.test.cjs"),
            "require('missing-roundtable-fixture')",
        )?;
        let e = test(dir.path(), "node", &CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(e.downcast_ref::<Failure>().unwrap().0, Kind::Environment);
        Ok(())
    }
}
