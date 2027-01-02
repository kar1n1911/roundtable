//! Reads quota limits from the output of a CLI or an HTTP response.
use super::*;
use crate::quota::{
    clock::Zone,
    detect::{self, Limit},
};
use std::process::Output;

const BODY_BYTES: usize = 8 * 1024;

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub(crate) fn failure(text: &str) -> Option<Limit> {
    detect::failure(text, now(), Zone::Local)
}

/// Call this before reading the answer. A notice can also arrive with exit code 0.
pub(crate) fn cli(id: &str, output: &Output, prompt: &str) -> Option<Limit> {
    if output.status.success() {
        let text = std::str::from_utf8(&output.stdout).ok()?;
        return detect::notice(text, now(), Zone::Local);
    }
    if id == "codex"
        && let Some(reason) = codex_cli::failed_turn(&output.stdout)
    {
        return failure(&reason);
    }
    let stderr = detect::tail(&output.stderr, prompt);
    let mut stdout = detect::tail(&output.stdout, prompt);
    // agy prints its partial answer there, which can discuss quotas. Only an error line counts.
    if id == "agy" {
        let last = stdout.lines().last().unwrap_or_default().trim().to_owned();
        let prefix = last.to_ascii_lowercase();
        let is_error = ["error:", "fatal:", "api error"].iter().any(|word| prefix.starts_with(word));
        stdout = if is_error { last } else { String::new() };
    }
    failure(&format!("{stderr}\n{stdout}"))
}

/// Like `error_for_status`, but keeps what the server said about its limit.
pub(crate) async fn checked(mut response: reqwest::Response) -> Result<reqwest::Response> {
    let Err(error) = response.error_for_status_ref() else {
        return Ok(response);
    };
    let retry_after = response
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .map(String::from);
    let mut body = Vec::new();
    while body.len() < BODY_BYTES {
        // The status alone is enough when the body breaks off.
        let Ok(Some(chunk)) = response.chunk().await else { break };
        body.extend_from_slice(&chunk);
    }
    body.truncate(BODY_BYTES);
    let text = String::from_utf8_lossy(&body);
    let status = response.status().as_u16();
    match detect::http(status, retry_after.as_deref(), &text, now(), Zone::Local) {
        Some(limit) => Err(limit.into()),
        None => Err(error.into()),
    }
}
