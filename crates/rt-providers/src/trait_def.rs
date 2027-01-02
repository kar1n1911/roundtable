use rt_infra::Result;
use rt_protocol::*;
use serde::Serialize;
use std::{collections::BTreeMap, future::Future, path::PathBuf, pin::Pin};
use tokio_util::sync::CancellationToken;
#[derive(Clone, Debug, Hash, PartialEq, Eq, Serialize)]
pub enum CompanyId {
    OpenAi,
    Anthropic,
    Google,
    Local,
    Other(String),
}
#[derive(Clone, Debug, Serialize)]
pub struct SkillProfile {
    pub skill: BTreeMap<TaskKind, f64>,
    pub minutes: BTreeMap<TaskKind, f64>,
    pub cost: BTreeMap<TaskKind, f64>,
}
pub fn profile(runtime: &str) -> SkillProfile {
    let (skill, minutes, cost) = match runtime {
        "claude" => ([0.95, 0.8, 0.75, 0.95], [8, 12, 6, 5], [6, 10, 4, 4]),
        "codex" => ([0.8, 0.95, 0.7, 0.85], [6, 6, 4, 4], [5, 8, 3, 3]),
        "agy" | "gemini" => ([0.75, 0.6, 0.9, 0.7], [15, 20, 10, 8], [8, 15, 6, 5]),
        "oauth" | "chatgpt" => ([0.8, 0.5, 0.7, 0.8], [3, 5, 3, 2], [3, 5, 2, 2]),
        _ => ([0.4, 0.3, 0.5, 0.4], [4, 6, 3, 2], [0; 4]),
    };
    let map = |values: [f64; 4]| TaskKind::ALL.into_iter().zip(values).collect();
    SkillProfile {
        skill: map(skill),
        minutes: map(minutes.map(f64::from)),
        cost: map(cost.map(f64::from)),
    }
}
pub fn company(runtime: &str, model: &str) -> CompanyId {
    use CompanyId::*;
    match runtime {
        "codex" | "oauth" | "chatgpt" => OpenAi,
        "claude" => Anthropic,
        "local" => Local,
        "agy" | "gemini" => crate::adapters::agy_cli::company(model),
        name => Other(name.into()),
    }
}
#[derive(Clone, Debug, Default)]
pub enum SessionMode {
    #[default]
    Ephemeral,
    Persistent {
        session_id: String,
        resume: bool,
    },
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderMetadata {
    pub id: String,
    pub label: String,
    pub is_native_cli: bool,
    pub default_role: RoleId,
    pub default_effort: EffortMode,
    pub base_profile: SkillProfile,
}
#[derive(Default, Clone)]
pub struct Request {
    pub model: String,
    pub effort: Option<EffortTier>,
    pub permission: WorkspacePermission,
    pub session: SessionMode,
    pub cwd: PathBuf,
    pub prompt: String,
    pub port: Option<u16>,
    pub blind: bool,
    pub reply: crate::ReplyContract,
    /// Only explicit workspaces may grant sandboxed terminal access to read-only agy.
    pub workspace_bound: bool,
    /// Transport attempts, excluding local cooldown refusals.
    pub invocations: Option<std::sync::Arc<std::sync::atomic::AtomicU32>>,
    /// The user asked for this very call, so a resting account is tried anyway.
    pub by_hand: bool,
    /// Codex allocates its own thread id on the first persistent invocation.
    pub thread_id: Option<std::sync::Arc<std::sync::OnceLock<String>>>,
    /// A private folder for temporary files, so that the shared one stays out of the call.
    pub scratch: Option<PathBuf>,
}
impl Request {
    pub(crate) fn env<'a>(&'a self, key: Option<(&'a str, &'a str)>) -> Vec<(&'a str, &'a str)> {
        let scratch = self.scratch.as_deref().and_then(std::path::Path::to_str);
        let folders = scratch.into_iter().flat_map(|dir| ["TMPDIR", "TMP", "TEMP"].map(|name| (name, dir)));
        key.into_iter().chain(folders).collect()
    }
}
#[derive(Debug)]
pub struct Invocation {
    pub program: String,
    pub args: Vec<String>,
    pub stdin: String,
}
pub type Pending<'a, Output> = Pin<Box<dyn Future<Output = Result<Output>> + Send + 'a>>;
pub trait ProviderAdapter: Send + Sync {
    fn config(&self) -> Result<crate::config::ProviderConfig> {
        Ok(Default::default())
    }
    fn metadata(&self) -> ProviderMetadata;
    fn resolve_company(&self, model: &str) -> CompanyId {
        company(&self.metadata().id, model)
    }
    fn discover(&self) -> Pending<'_, bool>;
    fn list_models(&self, port: Option<u16>) -> Pending<'_, Vec<String>>;
    fn build_invocation(&self, request: &Request) -> Result<Invocation>;
    fn invoke(&self, request: Request, cancel: CancellationToken) -> Pending<'_, String>;
}
