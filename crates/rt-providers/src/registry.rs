use crate::{adapters::Builtin, *};
use rt_protocol::RoleId::*;
use std::{collections::BTreeMap, path::PathBuf, sync::Arc};
#[derive(Default, Clone)]
pub struct ProviderRegistry {
    registered: BTreeMap<String, Arc<dyn ProviderAdapter>>,
    dir: Option<PathBuf>,
}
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
            registry.register(Arc::new(Builtin {
                id,
                label,
                role,
                dir: dir.clone(),
            }));
        }
        registry.dir = Some(dir);
        registry
    }
    pub fn register(&mut self, adapter: Arc<dyn ProviderAdapter>) {
        self.registered.insert(adapter.metadata().id, adapter);
    }
    pub fn get(&self, id: &str) -> Option<Arc<dyn ProviderAdapter>> {
        let id = match id {
            "gemini" => "agy",
            "oauth" => "chatgpt",
            other => other,
        };
        if let Some(adapter) = self.registered.get(id) {
            return Some(adapter.clone());
        }
        let dir = self.dir.as_ref()?;
        let cfg = config::get(dir, id).ok()?;
        cfg.custom.then(|| {
            Arc::new(adapters::custom::Custom {
                id: id.into(),
                cfg,
                dir: dir.clone(),
            }) as Arc<dyn ProviderAdapter>
        })
    }
    pub async fn discover(&self) -> Vec<ProviderMetadata> {
        let mut jobs = tokio::task::JoinSet::new();
        for (index, adapter) in self.iter().enumerate() {
            jobs.spawn(async move {
                adapter
                    .discover()
                    .await
                    .unwrap_or(false)
                    .then(|| (index, adapter.metadata()))
            });
        }
        let mut ready = Vec::new();
        while let Some(result) = jobs.join_next().await {
            if let Ok(Some(row)) = result {
                ready.push(row);
            }
        }
        ready.sort_by_key(|row| row.0);
        ready.into_iter().map(|(_, provider)| provider).collect()
    }

    pub fn iter(&self) -> impl Iterator<Item = Arc<dyn ProviderAdapter>> {
        let mut entries = self.registered.clone();
        if let Some(dir) = &self.dir
            && let Ok(configs) = config::load(dir)
        {
            for (id, cfg) in configs {
                if cfg.custom {
                    entries.insert(
                        id.clone(),
                        Arc::new(adapters::custom::Custom {
                            id,
                            cfg,
                            dir: dir.clone(),
                        }),
                    );
                }
            }
        }
        entries.into_values()
    }
}
