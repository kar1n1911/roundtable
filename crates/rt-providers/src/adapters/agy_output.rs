use super::*;
use crate::{Gap, quota::detect::Limit};
use std::io::{Read, Seek, SeekFrom};

pub(super) struct Log(tempfile::TempDir);
impl Log {
    pub fn attach(call: &mut Invocation) -> Result<Self> {
        let mut builder = tempfile::Builder::new();
        builder.prefix("rt-agy-");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(std::fs::Permissions::from_mode(0o700));
        }
        let dir = builder.tempdir()?;
        let path = dir.path().join("call.log");
        call.args
            .splice(0..0, ["--log-file".into(), path.to_string_lossy().into_owned()]);
        Ok(Self(dir))
    }
    pub fn read(self, prompt: &str, cfg: &config::ProviderConfig) -> Result<String> {
        let path = self.0.path().join("call.log");
        if !path.is_file() || path.is_symlink() {
            return Ok(String::new());
        }
        let mut file = std::fs::File::open(path)?;
        let mut bytes = Vec::new();
        const SIZE: u64 = 65536;
        file.seek(SeekFrom::Start(file.metadata()?.len().saturating_sub(SIZE)))?;
        file.take(SIZE).read_to_end(&mut bytes)?;
        let echo: std::collections::HashSet<_> = prompt.lines().map(str::trim).collect();
        let log = String::from_utf8_lossy(&bytes);
        Ok(cfg.redact(
            log.lines()
                .filter(|l| !echo.contains(l.trim()))
                .collect::<Vec<_>>()
                .join("\n"),
        ))
    }
}

// Never forward a log line. Even a redacted diagnostic may contain private project text.
pub(super) fn limit(log: &str) -> Option<Limit> {
    let lower = log.to_ascii_lowercase();
    ["quota exceeded", "resource_exhausted", "too many requests"]
        .into_iter()
        .find(|key| lower.contains(key))
        .and_then(limits::failure)
}
pub(super) fn denied(log: &str) -> Option<Gap> {
    let (_, tool) = log.rsplit_once("soft-denying tool confirmation")?;
    let tool = tool
        .trim_start_matches(|c: char| !c.is_ascii_alphabetic())
        .split(|c: char| !c.is_ascii_alphabetic() && c != '_')
        .next()?;
    Some(match tool.to_lowercase().replace('_', "").as_str() {
        "readfile" | "listdirectory" | "grep" | "glob" => Gap::ReadDenied,
        "bash" | "command" => Gap::CommandDenied,
        _ => Gap::ToolDenied,
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    #[tokio::test]
    async fn private_log_and_nonempty_partial_stdout() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("agy");
        std::fs::write(
            &path,
            r#"#!/bin/sh
if [ "$1" = usage ]; then exit 1; fi
test "$1" = --log-file || exit 1
echo "$2" >> logs
cat diagnostic > "$2"
cat output
"#,
        )?;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))?;
        config::configure(
            dir.path(),
            "agy",
            &serde_json::json!({"binaryPath":path,"apiKey":"test-secret"}),
        )?;
        let adapter = ProviderRegistry::at(dir.path().into()).get("agy").unwrap();
        let ask = |log: &str, output: &str, reply| {
            std::fs::write(dir.path().join("diagnostic"), log).unwrap();
            std::fs::write(dir.path().join("output"), output).unwrap();
            let req = Request {
                cwd: dir.path().into(),
                reply,
                ..Default::default()
            };
            tokio::time::timeout(Duration::from_secs(5), adapter.invoke(req, Default::default()))
        };
        use ReplyContract::*;
        for (tool, gap) in [
            ("ReadFile", Gap::ReadDenied),
            ("Bash", Gap::CommandDenied),
            ("Other", Gap::ToolDenied),
        ] {
            let log = format!("test-secret Print mode: soft-denying tool confirmation \"{tool}\"");
            let error = ask(&log, "I'm listing files...", Final).await?.unwrap_err();
            assert_eq!(error.downcast::<IncompleteReply>()?.0, gap);
            assert!(ask(&log, "partial", Plain).await?.is_err());
            assert_eq!(
                ask(&log, "thinking\n<roundtable-final>done</roundtable-final>", Final).await??,
                "done"
            );
        }
        let err = ask("test-secret quota exceeded", "reading", Final).await?.unwrap_err();
        assert!(err.is::<crate::quota::QuotaExhausted>());
        assert!(!format!("{err:?}").contains("secret"));
        assert!(limit("RESOURCE_EXHAUSTED").is_some());
        let paths = std::fs::read_to_string(dir.path().join("logs"))?;
        assert_eq!(paths.lines().collect::<std::collections::HashSet<_>>().len(), 10);
        assert!(
            paths
                .lines()
                .all(|p| !std::path::Path::new(p).parent().unwrap().exists())
        );
        Ok(())
    }
}
