pub mod agy_cli;
pub mod chatgpt_oauth;
mod claude_cli;
mod codex_cli;
mod local_http;
mod orca_session;
use crate::*;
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
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async move {
            Ok(match self.id {
                "local" => self.list_models(None).await.is_ok_and(|models| !models.is_empty()),
                "chatgpt" => chatgpt_oauth::signed_in(&self.dir),
                "orca-session" => orca_session::available(),
                name => rt_infra::platform::executable(name).is_some(),
            })
        })
    }
    fn list_models(&self, port: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async move {
            match self.id {
                "local" => local_http::models(port).await,
                "chatgpt" => chatgpt_oauth::models(&self.dir).await,
                "claude" => Ok(["fable", "opus", "sonnet", "haiku"].map(String::from).to_vec()),
                "codex" => codex_cli::models(),
                "agy" => agy_cli::models().await,
                _ => Ok(vec![]),
            }
        })
    }
    fn build_invocation(&self, request: &Request) -> Result<Invocation> {
        ensure!(
            !request.blind || matches!(request.session, SessionMode::Ephemeral),
            "盲审必须使用独立会话"
        );
        let mut invocation =
            Invocation { program: self.id.into(), args: vec![], stdin: request.prompt.clone() };
        match self.id {
            "claude" => claude_cli::build(request, &mut invocation),
            "codex" => codex_cli::build(request, &mut invocation),
            "agy" => agy_cli::build(request, &mut invocation),
            "orca-session" => orca_session::build(request, &mut invocation)?,
            "chatgpt" => invocation.program = chatgpt_oauth::RESPONSES.into(),
            "local" => invocation.program = local_http::endpoint(request.port, "chat/completions"),
            _ => bail!("未知供应商"),
        }
        Ok(invocation)
    }
    fn invoke(&self, request: Request, cancel: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            tokio::select! {
                _ = cancel.cancelled() => bail!("已取消"),
                output = self.execute(&request,&cancel) => output
            }
        })
    }
}
impl Builtin {
    async fn execute(&self, request: &Request, cancel: &CancellationToken) -> Result<String> {
        match self.id {
            "orca-session" => return orca_session::invoke(request, cancel).await,
            "local" => return local_http::invoke(request).await,
            "chatgpt" => return chatgpt_oauth::invoke(&self.dir, request).await,
            _ => {}
        }
        let call = self.build_invocation(request)?;
        let output = rt_infra::process::run(
            &call.program,
            &call.args,
            &request.cwd,
            &call.stdin,
            Duration::from_secs(600),
            cancel,
        )
        .await?;
        let diagnostics = String::from_utf8_lossy(&output.stderr);
        if !output.status.success() && quota::quota_error(&diagnostics) {
            bail!("额度不足")
        }
        ensure!(output.status.success(), "{} 调用失败 {}", self.id, output.status);
        let text = String::from_utf8(output.stdout)?;
        ensure!(!text.trim().is_empty(), "空回复");
        if self.id == "codex" && matches!(request.session, SessionMode::Persistent { .. }) {
            return codex_cli::parse_events(&text, request);
        }
        if self.id == "claude" && request.blind {
            return reply_parser::extract_final(&text);
        }
        Ok(text.trim().into())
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
