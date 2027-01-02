use crate::crd::*;
use anyhow::{Context, Result, ensure};
use rt_providers::{ProviderRegistry, Request, SessionMode};
use std::{future::Future, path::PathBuf, pin::Pin};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Explain,
    Proposal,
    Critique,
    Rfc,
    Work,
    Consult,
    Finalize,
    Review,
    Delivery,
}

pub struct Call {
    pub permission: rt_protocol::WorkspacePermission,
    pub workspace_bound: bool,
    pub port: Option<u16>,
    pub stage: Stage,
    pub peer: PeerNodeSpec,
    pub cwd: PathBuf,
    pub prompt: String,
    pub object: String,
    pub attempt: usize,
}
pub type Response<'a> = Pin<Box<dyn Future<Output = Result<String>> + Send + 'a>>;
pub trait PeerExecutor: Send + Sync {
    fn invoke(&self, call: Call, cancel: CancellationToken) -> Response<'_>;
}

pub struct ProviderExecutor(pub ProviderRegistry);
impl PeerExecutor for ProviderExecutor {
    fn invoke(&self, call: Call, cancel: CancellationToken) -> Response<'_> {
        Box::pin(async move {
            let adapter = self.0.get(&call.peer.runtime).context("未知运行时")?;
            if call.peer.runtime != "local" || call.port.is_none() {
                ensure!(adapter.discover().await?, "未找到 {}", call.peer.runtime);
            }
            let request = Request {
                model: call.peer.model,
                permission: call.permission,
                port: call.port,
                session: SessionMode::Ephemeral,
                blind: true,
                workspace_bound: call.workspace_bound,
                reply: rt_providers::ReplyContract::Final,
                effort: Some(rt_protocol::EffortTier::Medium),
                cwd: call.cwd,
                prompt: call.prompt,
                ..Default::default()
            };
            adapter.invoke(request, cancel).await
        })
    }
}
