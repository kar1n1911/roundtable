pub mod agy_cli;
mod agy_output;
pub mod chatgpt_oauth;
mod claude_cli;
pub(crate) mod codex_cli;
pub(crate) mod custom;
pub(crate) mod limits;
pub(crate) mod local_http;
mod orca_session;
use crate::*;
use rt_infra::Context;
use rt_infra::{Result, bail, ensure};
use rt_protocol::*;
use std::{path::PathBuf, time::Duration};
use tokio_util::sync::CancellationToken;
pub(crate) struct Builtin {
    pub id: &'static str,
    pub label: &'static str,
    pub role: RoleId,
    pub dir: PathBuf,
}
impl ProviderAdapter for Builtin {
    fn metadata(&self) -> ProviderMetadata {
        ProviderMetadata {
            id: self.id.into(),
            label: self.label.into(),
            is_native_cli: matches!(self.id, "codex" | "claude" | "agy"),
            default_role: self.role,
            default_effort: if self.id == "agy" {
                EffortMode::Fixed(EffortTier::Medium)
            } else {
                EffortMode::Auto
            },
            base_profile: profile(self.id),
        }
    }
    fn config(&self) -> Result<config::ProviderConfig> {
        config::get(&self.dir, self.id)
    }
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async move {
            let cfg = self.config()?;
            if !cfg.enabled {
                return Ok(false);
            }
            Ok(match self.id {
                "local" => self.list_models(None).await.is_ok_and(|models| !models.is_empty()),
                "chatgpt" => chatgpt_oauth::signed_in(&self.dir),
                "orca-session" => orca_session::available(),
                name => cfg.binary(name).is_some(),
            })
        })
    }
    fn list_models(&self, port: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async move {
            let cfg = self.config()?;
            if !cfg.enabled {
                return Ok(vec![]);
            }
            let mut ids = match self.id {
                "local" => local_http::models(&cfg, port).await?,
                "chatgpt" => chatgpt_oauth::models(&self.dir).await?,
                "agy" => agy_cli::models(&cfg).await?,
                _ => catalog(self.id),
            };
            ids.retain(|id| !cfg.disabled_models.contains(id));
            Ok(ids)
        })
    }
    fn build_invocation(&self, request: &Request) -> Result<Invocation> {
        let cfg = self.config()?;
        let mut req = request.clone();
        self.prepare(&cfg, &mut req)?;
        self.build(&cfg, &req)
    }
    fn invoke(&self, mut request: Request, cancel: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            let cfg = self.config()?;
            self.prepare(&cfg, &mut request)?;
            tokio::select! {
                _ = cancel.cancelled() => bail!("已取消"),
                output = self.execute(&cfg,&request,&cancel) => output.map(|text|cfg.redact(text))
            }
        })
    }
}

pub(crate) fn catalog(id: &str) -> Vec<String> {
    let mut ids = match id {
        "claude" => ["opus", "sonnet", "haiku", "fable"].map(String::from).to_vec(),
        "codex" => codex_cli::models().unwrap_or_default(),
        _ => return vec![],
    };
    let model = config::default_model(id);
    if !ids.iter().any(|m| m == model) {
        ids.insert(0, model.into())
    }
    ids
}

impl Builtin {
    fn prepare(&self, cfg: &config::ProviderConfig, request: &mut Request) -> Result<()> {
        ensure!(cfg.enabled, "供应商已停用");
        if request.model.trim().is_empty() {
            request.model = cfg.model(self.id)
        }
        Ok(())
    }
    fn build(&self, cfg: &config::ProviderConfig, request: &Request) -> Result<Invocation> {
        ensure!(
            !request.blind || matches!(request.session, SessionMode::Ephemeral),
            "盲审必须使用独立会话"
        );
        let mut invocation = Invocation {
            program: self.id.into(),
            args: vec![],
            stdin: request.prompt.clone(),
        };
        if self.metadata().is_native_cli {
            request.reply.instruct(&mut invocation.stdin);
            if let Some(path) = cfg.binary(self.id) {
                invocation.program = path.to_string_lossy().into_owned()
            } else {
                ensure!(cfg.binary_path.is_none(), "配置的程序不可用")
            }
        }
        match self.id {
            "claude" => claude_cli::build(request, &mut invocation),
            "codex" => codex_cli::build(request, &mut invocation),
            "agy" => agy_cli::build(request, &mut invocation),
            "orca-session" => orca_session::build(request, &mut invocation)?,
            "chatgpt" => invocation.program = chatgpt_oauth::RESPONSES.into(),
            "local" => invocation.program = local_http::endpoint(cfg, request.port, "chat/completions")?,
            _ => bail!("未知供应商"),
        }
        Ok(invocation)
    }
    async fn execute(
        &self,
        cfg: &config::ProviderConfig,
        request: &Request,
        cancel: &CancellationToken,
    ) -> Result<String> {
        match self.id {
            "orca-session" => return orca_session::invoke(request, cancel).await,
            "local" => return local_http::invoke(cfg, request).await,
            "chatgpt" => return chatgpt_oauth::invoke(&self.dir, request).await,
            _ => {}
        }
        let mut call = self.build(cfg, request)?;
        let log = (self.id == "agy")
            .then(|| agy_output::Log::attach(&mut call))
            .transpose()?;
        std::path::Path::new(&call.program)
            .is_absolute()
            .then_some(())
            .context("未安装 CLI")?;
        let output = rt_infra::process::run_with_env(
            &call.program,
            &call.args,
            &request.cwd,
            &call.stdin,
            Duration::from_secs(600),
            cancel,
            &request.env(cfg.key(self.id)),
        )
        .await?;
        let log = log
            .map(|log| log.read(call.args.last().unwrap_or(&request.prompt), cfg))
            .transpose()?
            .unwrap_or_default();
        let text = std::str::from_utf8(&output.stdout);
        let complete = self.id == "agy"
            && request.reply != ReplyContract::Plain
            && text.is_ok_and(|t| crate::final_reply::tagged(t).is_some());
        if let Some(mut limit) = limits::cli(self.id, &output, &request.prompt).or_else(|| {
            if output.status.success() && !complete {
                agy_output::limit(&log)
            } else {
                None
            }
        }) {
            if self.id == "agy" {
                agy_cli::add_reset(cfg, &request.model, &mut limit, cancel).await;
            }
            return Err(limit.into());
        }
        ensure!(output.status.success(), "{} 调用失败 {}", self.id, output.status);
        let text = text?;

        if self.id == "codex" && matches!(request.session, SessionMode::Persistent { .. }) {
            return codex_cli::parse_events(text, request);
        }
        request.reply.extract(text, agy_output::denied(&log))
    }
}
fn options(request: &Request, args: &mut Vec<String>, codex: bool) {
    if !request.model.is_empty() {
        args.extend(["--model".into(), request.model.clone()]);
    }
    if let Some(level) = request.effort {
        if codex {
            args.extend(["-c".into(), format!("model_reasoning_effort={:?}", level.as_str())]);
        } else {
            args.extend(["--effort".into(), level.as_str().into()]);
        }
    }
}
