use super::*;
use crate::quota::{QuotaExhausted, detect::Limit, is_gemini};
use rt_protocol::{QuotaLimit, QuotaSource, QuotaWindow};
pub fn company(model: &str) -> CompanyId {
    let name = model.to_lowercase();
    if name.starts_with("claude-") {
        CompanyId::Anthropic
    } else if name.starts_with("gpt-") {
        CompanyId::OpenAi
    } else {
        CompanyId::Google
    }
}
pub fn build(request: &Request, call: &mut Invocation) {
    let read = request.permission == WorkspacePermission::Read;
    let mode = if read { "plan" } else { "accept-edits" };
    let path = request
        .workspace_bound
        .then(|| request.cwd.canonicalize().ok())
        .flatten();
    let settings = settings(request.permission, path.as_deref(), cfg!(target_os = "macos"));
    call.stdin.push_str(if settings["toolPermission"] == "request-review" {
        "\n使用内置文件读取、目录和搜索工具，不调用终端或需要确认的工具。"
    } else if read {
        "\n只在工作区内只读检索。可用沙箱终端列目录和搜索，禁止写入。工具受限时说明证据缺口并交付终稿。"
    } else {
        "\n仅在授权范围内读取和编辑，优先使用内置文件工具，避免需要确认的操作。"
    });
    call.args = [
        "--sandbox",
        "--mode",
        mode,
        "--disable-slash-commands",
        "--output-format",
        "text",
        "--settings",
    ]
    .map(String::from)
    .to_vec();
    call.args.push(settings.to_string());
    options(request, &mut call.args, false);
    call.args.extend(["-p".into(), std::mem::take(&mut call.stdin)]);
}
pub async fn models(cfg: &config::ProviderConfig) -> Result<Vec<String>> {
    let program = cfg
        .binary("agy")
        .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))?;
    let output = rt_infra::process::run_with_env(
        &program.to_string_lossy(),
        &["models".into()],
        &std::env::temp_dir(),
        "",
        Duration::from_secs(12),
        &Default::default(),
        cfg.key("agy").as_slice(),
    )
    .await?;
    ensure!(output.status.success(), "无法查询 agy 模型");
    let pattern = regex::Regex::new(r"(?i)^(gemini|claude|gpt|models/)[-\w./]*$")?;
    let raw = String::from_utf8(output.stdout)?;
    Ok(raw
        .lines()
        .filter_map(|line| line.split_whitespace().find(|word| pattern.is_match(word)))
        .map(String::from)
        .collect())
}

/// agy reports the limit without a time, but lists its reset times on request.
pub(crate) async fn add_reset(
    cfg: &config::ProviderConfig,
    model: &str,
    limit: &mut Limit,
    cancel: &CancellationToken,
) {
    let diagnostic = match limit {
        Limit::Exhausted(error) if error.reset_at_ms.is_none() && !error.billing => &error.diagnostic,
        Limit::Throttled(error) if error.after_ms.is_none() => &error.diagnostic,
        _ => return,
    };
    let Some(program) = cfg.binary("agy") else { return };
    let output = rt_infra::process::run_with_env(
        &program.to_string_lossy(),
        &["usage".into()],
        &std::env::temp_dir(),
        "",
        Duration::from_secs(20),
        cancel,
        cfg.key("agy").as_slice(),
    )
    .await;
    // Without a report the limit itself still stands.
    let Ok(output) = output else { return };
    if !output.status.success() {
        return;
    }
    let now = chrono::Utc::now().timestamp_millis();
    if let Some(found) = exhausted_window(&String::from_utf8_lossy(&output.stdout), model, now) {
        *limit = Limit::Exhausted(QuotaExhausted::new(found, diagnostic));
    }
}

/// Rows are `group, window, remaining, reset time`, separated by tabs. The latest reset of the
/// empty windows decides, because all of them have to refill.
pub(crate) fn exhausted_window(report: &str, model: &str, now: i64) -> Option<QuotaLimit> {
    static COLOR: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new("\x1b\\[[0-9;]*m").unwrap());
    let report = COLOR.replace_all(report, "");
    let group = if is_gemini(model) {
        "gemini models"
    } else {
        "claude and gpt models"
    };
    let rows = report.lines().filter_map(|line| {
        let cells: Vec<_> = line.split('\t').map(str::trim).collect();
        let [name, label, left, reset, ..] = cells[..] else {
            return None;
        };
        let left: f64 = left.trim_end_matches('%').trim().parse().ok()?;
        let at = chrono::DateTime::parse_from_rfc3339(reset).ok()?.timestamp_millis();
        if !name.eq_ignore_ascii_case(group) || left != 0. || at <= now {
            return None;
        }
        let label = label.to_ascii_lowercase().replace('-', " ");
        let window = if label.contains("five hour") || label.contains("5 hour") {
            QuotaWindow::FiveHour
        } else if label.contains("week") {
            QuotaWindow::Weekly
        } else {
            QuotaWindow::Unknown
        };
        Some((at, window))
    });
    let (at, window) = rows.max_by_key(|(at, window)| (*at, *window == QuotaWindow::Weekly))?;
    Some(QuotaLimit {
        window,
        reset_at_ms: Some(at),
        source: QuotaSource::Usage,
        billing: false,
    })
}

fn settings(permission: WorkspacePermission, cwd: Option<&std::path::Path>, mac: bool) -> serde_json::Value {
    use serde_json::json;
    if permission != WorkspacePermission::Read {
        return json!({"toolPermission":"proceed-in-sandbox","allowNonWorkspaceAccess":permission==WorkspacePermission::Full});
    }
    if mac
        && let Some(path) = cwd.and_then(|p| p.to_str())
        && !path.contains(['(', ')', '*', '\n', '\r'])
        && path.starts_with('/')
        && path != "/"
    {
        return json!({"toolPermission":"proceed-in-sandbox","allowNonWorkspaceAccess":false,"permissions":{"deny":[format!("write_file({path})")]}});
    }
    json!({"toolPermission":"request-review","allowNonWorkspaceAccess":false,"permissions":{"deny":["command(*)","write_file(*)"]}})
}

#[test]
fn readonly_policy_requires_a_safe_directory_and_macos() {
    use std::path::Path;
    let read = WorkspacePermission::Read;
    let root = Some(Path::new("/repo"));
    let cfg = settings(read, root, true);
    assert_eq!(cfg["permissions"]["deny"][0], "write_file(/repo)");
    assert_eq!(cfg["toolPermission"], "proceed-in-sandbox");
    assert_eq!(cfg["allowNonWorkspaceAccess"], false);
    for cfg in [
        settings(read, root, false),
        settings(read, None, true),
        settings(read, Some(Path::new("/x(*)")), true),
    ] {
        assert_eq!(
            cfg["permissions"]["deny"],
            serde_json::json!(["command(*)", "write_file(*)"])
        );
    }
}
