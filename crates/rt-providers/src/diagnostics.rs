use crate::{
    adapters::{self, chatgpt_oauth, local_http},
    config::{self, ProviderConfig},
};
use rt_infra::Result;
use serde::Serialize;
use serde_json::Value;
use std::{path::Path, time::Duration};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub id: String,
    pub label: String,
    pub company: String,
    pub kind: String,
    pub enabled: bool,
    pub state: String,
    pub installed: bool,
    pub authenticated: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub auth_method: Option<String>,
    pub account: Option<String>,
    pub expires_at: Option<String>,
    pub endpoint: Option<String>,
    pub has_api_key: bool,
    pub masked_api_key: Option<String>,
    pub default_model: String,
    pub models: Vec<String>,
    pub disabled_models: Vec<String>,
    pub login_command: Option<String>,
    pub install_hint: String,
    pub diagnostic: Option<String>,
}

fn mask(key: &str) -> String {
    if key.chars().count() <= 6 {
        return "••••".into();
    }
    let suffix = key
        .chars()
        .skip(key.chars().count() - 4)
        .collect::<String>();
    let prefix = if key.starts_with("sk-") { "sk-" } else { "" };
    format!("{prefix}••••{suffix}")
}

fn initial(id: &str, cfg: &ProviderConfig) -> Result<ProviderStatus> {
    let (label, company, kind, login, hint) = match id {
        "claude" => (
            "Claude Code",
            "Anthropic",
            "cli",
            Some("claude auth login"),
            "npm install -g @anthropic-ai/claude-code",
        ),
        "codex" => (
            "Codex CLI",
            "OpenAI",
            "cli",
            Some("codex login"),
            "npm install -g @openai/codex",
        ),
        "agy" => (
            "Gemini (agy)",
            "Google",
            "cli",
            Some("agy login"),
            "agy install",
        ),
        "local" => (
            "Local / OpenAI HTTP",
            "Local",
            "http",
            None,
            "Ollama (127.0.0.1:11434/v1) / LM Studio (127.0.0.1:1234/v1)",
        ),
        "chatgpt" => ("ChatGPT OAuth", "OpenAI", "oauth", None, "ChatGPT OAuth"),
        _ => rt_infra::bail!("未知供应商"),
    };
    let binary_path = if kind == "cli" {
        cfg.binary(id)
            .or_else(|| cfg.binary_path.as_ref().map(Into::into))
            .map(|p| p.to_string_lossy().into_owned())
    } else {
        None
    };
    let installed = kind != "cli" || cfg.binary(id).is_some();
    let endpoint = if id == "local" {
        Some(
            local_http::endpoint(cfg, None, "")?
                .trim_end_matches('/')
                .into(),
        )
    } else {
        None
    };
    Ok(ProviderStatus {
        id: id.into(),
        label: label.into(),
        company: company.into(),
        kind: kind.into(),
        enabled: cfg.enabled,
        state: "needs_auth".into(),
        installed,
        authenticated: false,
        binary_path,
        version: None,
        auth_method: None,
        account: None,
        expires_at: None,
        endpoint,
        has_api_key: cfg.api_key.is_some(),
        masked_api_key: cfg.api_key.as_deref().map(mask),
        default_model: cfg.model(id),
        models: adapters::catalog(id),
        disabled_models: cfg.disabled_models.clone(),
        login_command: login.map(String::from),
        install_hint: hint.into(),
        diagnostic: None,
    })
}

async fn probe(s: &mut ProviderStatus, cfg: &ProviderConfig, dir: &Path) {
    match s.id.as_str() {
        "local" => match local_http::models(cfg, None).await {
            Ok(ids) => {
                s.models = ids;
                s.authenticated = true;
                s.auth_method = Some(
                    if s.has_api_key {
                        "HTTP + API Key"
                    } else {
                        "Local HTTP"
                    }
                    .into(),
                )
            }
            Err(err) => {
                s.state = "unreachable".into();
                s.diagnostic = Some(err.to_string())
            }
        },
        "chatgpt" => {
            s.authenticated = chatgpt_oauth::signed_in(dir);
            if s.authenticated {
                s.auth_method = Some("OAuth".into())
            }
            if let Ok(raw) = std::fs::read(dir.join("oauth/session.json"))
                && let Ok(data) = serde_json::from_slice::<Value>(&raw)
            {
                s.expires_at = data["expires"]
                    .as_i64()
                    .and_then(chrono::DateTime::from_timestamp_millis)
                    .map(|d| d.to_rfc3339());
            }
        }
        _ => crate::cli_probe::probe_cli(s, cfg).await,
    }
}

pub async fn status(dir: &Path, id: &str, cfg: ProviderConfig) -> Result<ProviderStatus> {
    let mut s = initial(id, &cfg)?;
    if !s.installed {
        s.state = "not_installed".into()
    } else if cfg.enabled {
        if tokio::time::timeout(Duration::from_secs(4), probe(&mut s, &cfg, dir))
            .await
            .is_err()
        {
            s.diagnostic = Some("连接探测超时".into());
            s.state = "unreachable".into();
        } else if s.authenticated {
            s.state = "connected".into()
        } else if s.diagnostic.is_none() {
            s.diagnostic = Some(format!("未登录 {}", s.label))
        }
    }
    if !cfg.enabled {
        s.state = "disabled".into()
    }
    for field in [
        &mut s.version,
        &mut s.account,
        &mut s.expires_at,
        &mut s.auth_method,
        &mut s.diagnostic,
    ]
    .into_iter()
    .flatten()
    {
        *field = cfg.redact(std::mem::take(field))
    }
    for model in &mut s.models {
        *model = cfg.redact(std::mem::take(model))
    }
    Ok(s)
}

pub async fn statuses(dir: &Path) -> Result<Vec<ProviderStatus>> {
    let configs = config::load(dir)?;
    let check = |id| status(dir, id, configs.get(id).cloned().unwrap_or_default());
    let [a, b, c, d, e] = config::IDS;
    let (a, b, c, d, e) = tokio::join!(check(a), check(b), check(c), check(d), check(e));
    Ok(vec![a?, b?, c?, d?, e?])
}
