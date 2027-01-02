use crate::{Result, ensure};
use std::{
    path::Path,
    process::{Output, Stdio},
    time::Duration,
};
use tokio::{io::AsyncWriteExt, process::Command};
use tokio_util::sync::CancellationToken;
pub async fn run(
    program: &str,
    args: &[String],
    cwd: &Path,
    input: &str,
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<Output> {
    run_with_env(program, args, cwd, input, timeout, cancel, &[]).await
}

/// `env` is added after the environment was cleaned, so it may hold the key of one provider.
pub async fn run_with_env(
    program: &str,
    args: &[String],
    cwd: &Path,
    input: &str,
    timeout: Duration,
    cancel: &CancellationToken,
    env: &[(&str, &str)],
) -> Result<Output> {
    let mut command = Command::new(program);
    crate::platform::clean_env(&mut command);
    command.envs(env.iter().copied());
    ensure!(!cancel.is_cancelled(), "已取消");
    let mut child = command
        .args(args)
        .current_dir(cwd)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    let write = async move {
        stdin.write_all(input.as_bytes()).await?;
        stdin.shutdown().await?;
        drop(stdin);
        Ok::<_, std::io::Error>(())
    };
    let execute = async { tokio::try_join!(write, child.wait_with_output()) };
    tokio::select! {
        _ = cancel.cancelled() => crate::bail!("已取消"),
        output = tokio::time::timeout(timeout, execute) => Ok(output??.1)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn child_waiting_for_eof() -> Result<()> {
        let args = ["-e".into(), "process.stdin.pipe(process.stdout)".into()];
        let input = "hello".repeat(65536);
        let output = run(
            "node",
            &args,
            &std::env::temp_dir(),
            &input,
            Duration::from_secs(5),
            &CancellationToken::new(),
        )
        .await?;
        assert_eq!(output.stdout, input.as_bytes());
        Ok(())
    }
    #[tokio::test]
    async fn cancellation_and_timeout() {
        let args = ["-e".into(), "setTimeout(()=>{},10000)".into()];
        let cancel = CancellationToken::new();
        let cwd = std::env::temp_dir();
        let run_node = |duration| run("node", &args, &cwd, "", duration, &cancel);
        let error = run_node(Duration::from_millis(50)).await.unwrap_err();
        assert!(error.is::<tokio::time::error::Elapsed>());
        let trigger = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            trigger.cancel();
        });
        let error = run_node(Duration::from_secs(2)).await.unwrap_err();
        assert_eq!(error.to_string(), "已取消");
    }
    #[tokio::test]
    async fn passes_text_without_shell_expansion() -> Result<()> {
        let raw = "$(echo test) && quote ' 🎯";
        let args = ["-e".into(), "process.stdin.pipe(process.stdout)".into()];
        let output =
            run("node", &args, &std::env::temp_dir(), raw, Duration::from_secs(5), &Default::default())
                .await?;
        assert_eq!(output.stdout, raw.as_bytes());
        Ok(())
    }
}
