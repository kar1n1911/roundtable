use crate::{adapters::Builtin, *};
use rt_protocol::RoleId::*;
use std::{collections::BTreeMap, path::PathBuf, sync::Arc};
#[derive(Default, Clone)]
pub struct ProviderRegistry(BTreeMap<String, Arc<dyn ProviderAdapter>>);
impl ProviderRegistry {
    pub fn with_builtins() -> Self {
        Self::at(rt_infra::data_dir::data_dir().unwrap_or_default())
    }
    pub fn at(dir: PathBuf) -> Self {
        let mut registry = Self::default();
        for (id, label, role) in [
            ("claude", "Claude Code", Architect),
            ("codex", "Codex", Engineer),
            ("agy", "Gemini", Recorder),
            ("chatgpt", "ChatGPT OAuth", Researcher),
            ("local", "本地 HTTP", Analyst),
            ("orca-session", "Orca 会话", Reviewer),
        ] {
            registry.register(Arc::new(Builtin { id, label, role, dir: dir.clone() }));
        }
        registry
    }
    pub fn register(&mut self, adapter: Arc<dyn ProviderAdapter>) {
        self.0.insert(adapter.metadata().id, adapter);
    }
    pub fn get(&self, id: &str) -> Option<&dyn ProviderAdapter> {
        let id = match id {
            "gemini" => "agy",
            "oauth" => "chatgpt",
            other => other,
        };
        self.0.get(id).map(AsRef::as_ref)
    }
    pub fn iter(&self) -> impl Iterator<Item = &dyn ProviderAdapter> {
        self.0.values().map(AsRef::as_ref)
    }
}
