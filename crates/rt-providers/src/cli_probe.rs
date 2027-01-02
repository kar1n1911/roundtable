use crate::{adapters::agy_cli, config::ProviderConfig, diagnostics::ProviderStatus};
use rt_infra::Result;
use serde_json::Value;
use std::{process::Output, time::Duration};

async fn command(bin: &str, args: &[&str], cfg: &ProviderConfig, id: &str) -> Result<Output> {
    rt_infra::process::run_with_env(
        bin,
        &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        &std::env::temp_dir(),
        "",
        Duration::from_secs(4),
        &Default::default(),
        cfg.key(id).as_slice(),
    )
    .await
}

fn text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

pub(crate) async fn probe_cli(s: &mut ProviderStatus, cfg: &ProviderConfig) {
    let Some(bin) = s.binary_path.clone() else {
        return;
    };
    let version = command(&bin, &["--version"], cfg, &s.id);
    let auth = async {
        match s.id.as_str() {
            "claude" => {
                if let Ok(o) = command(&bin, &["auth", "status"], cfg, "claude").await
                    && let Ok(v) = serde_json::from_slice::<Value>(&o.stdout)
                {
                    s.authenticated = v["loggedIn"] == true;
                    let method = text(&v["authMethod"]).unwrap_or_else(|| "claude.ai".into());
                    let tier = text(&v["planTier"]).or_else(|| text(&v["subscriptionType"]));
                    if s.authenticated {
                        s.auth_method =
                            Some(tier.map_or_else(|| method.clone(), |t| format!("{method} ({t})")))
                    }
                    s.account = text(&v["email"]);
                    s.expires_at = text(&v["loginExpiresAt"]);
                }
            }
            "codex" => {
                if let Ok(o) = command(&bin, &["login", "status"], cfg, "codex").await {
                    let response = format!(
                        "{} {}",
                        String::from_utf8_lossy(&o.stdout),
                        String::from_utf8_lossy(&o.stderr)
                    )
                    .to_lowercase();
                    s.authenticated = o.status.success()
                        && response.contains("logged in")
                        && !response.contains("not logged in");
                    if s.authenticated {
                        s.auth_method = Some(
                            if response.contains("api key") {
                                "API Key"
                            } else {
                                "ChatGPT"
                            }
                            .into(),
                        )
                    }
                }
            }
            _ => {
                s.models = agy_cli::models(cfg).await.unwrap_or_default();
                s.authenticated = !s.models.is_empty();
                if s.authenticated {
                    s.auth_method = Some("Google Account".into())
                }
            }
        }
    };
    let (output, ()) = tokio::join!(version, auth);
    if let Ok(o) = output {
        let raw = if o.stdout.is_empty() {
            o.stderr
        } else {
            o.stdout
        };
        s.version = String::from_utf8_lossy(&raw)
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(String::from);
    }
    if s.has_api_key {
        s.authenticated = true;
        s.auth_method = Some("API Key".into())
    }
}

pub(crate) async fn custom(s: &mut ProviderStatus) {
    if s.api_key_env.is_some() && !s.has_api_key {
        s.diagnostic = Some("需要配置 API Key".into());
    } else {
        s.authenticated = true;
        s.auth_method = Some(if s.has_api_key { "API Key" } else { "CLI" }.into());
    }
    if let Some(bin) = &s.binary_path
        && let Ok(out) = rt_infra::process::run(
            bin,
            &["--version".into()],
            &std::env::temp_dir(),
            "",
            Duration::from_secs(2),
            &Default::default(),
        )
        .await
        && out.status.success()
    {
        s.version = String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(str::trim)
            .find(|s| !s.is_empty())
            .map(String::from);
    }
}
