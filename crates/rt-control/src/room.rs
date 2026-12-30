use crate::{ControlPlane, crd::*, seats};
use anyhow::{Result, ensure};
use rt_protocol::{MemberRecord, WorkspacePermission};
use std::{path::PathBuf, sync::Arc};

pub type Notify = Arc<dyn Fn(&str) + Send + Sync>;

#[derive(Default)]
pub struct RoomSettings {
    pub members: Vec<MemberRecord>,
    pub permission: WorkspacePermission,
    pub project: Option<PathBuf>,
}

impl ControlPlane {
    fn configured(
        configs: &rt_providers::config::Configs,
        ids: Vec<String>,
    ) -> Result<Vec<PeerNode>> {
        let mut nodes = seats::nodes(ids)?;
        nodes.retain(|n| configs.get(&n.spec.runtime).is_none_or(|cfg| cfg.enabled));
        for n in &mut nodes {
            if let Some(cfg) = configs.get(&n.spec.runtime) {
                n.spec.model = cfg.model(&n.spec.runtime);
                n.spec.company = company(&n.spec.runtime, &n.spec.model);
            }
        }
        Ok(nodes)
    }
    pub fn resolve_nodes(
        &self,
        settings: &RoomSettings,
        explicit: Option<Vec<String>>,
    ) -> Result<Vec<PeerNode>> {
        let configs = rt_providers::config::load(&self.data_dir)?;
        if let Some(ids) = explicit.or_else(|| self.defaults.clone()) {
            return Self::configured(&configs, ids);
        }
        let active: Vec<_> = settings
            .members
            .iter()
            .filter(|m| {
                !m.paused
                    && !m.excluded
                    && !m.runtime.is_empty()
                    && configs.get(&m.runtime).is_none_or(|cfg| cfg.enabled)
            })
            .collect();
        if active.len() < 2 {
            return Self::configured(&configs, vec!["claude".into(), "codex".into()]);
        }
        active
            .into_iter()
            .map(|m| {
                let model = if m.model.trim().is_empty() {
                    configs
                        .get(&m.runtime)
                        .cloned()
                        .unwrap_or_default()
                        .model(&m.runtime)
                } else {
                    m.model.clone()
                };
                let company = company(&m.runtime, &model);
                Ok(PeerNode::new(
                    "PeerNode",
                    &m.who,
                    PeerNodeSpec {
                        runtime: m.runtime.clone(),
                        company,
                        model,
                        role: serde_json::to_value(m.role)?
                            .as_str()
                            .unwrap_or_default()
                            .into(),
                    },
                    PeerNodeStatus {
                        state: "Ready".into(),
                        ..Default::default()
                    },
                ))
            })
            .collect()
    }
}

impl ControlPlane {
    pub fn for_room(mut self, room: &str, notify: Notify) -> Result<Self> {
        ensure!(
            (1..=48).contains(&room.chars().count())
                && room
                    .chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_')),
            "无效房间"
        );
        self.dir.set_file_name(room);
        self.room = room.into();
        self.notify = notify;
        Ok(self)
    }

    pub(crate) fn directories(&self) -> impl Iterator<Item = &std::path::Path> {
        std::iter::once(self.dir.as_path()).chain(self.dir.parent().filter(|_| self.room == "main"))
    }
}

fn company(runtime: &str, model: &str) -> String {
    match rt_providers::company(runtime, model) {
        rt_providers::CompanyId::Other(id) => id.to_lowercase(),
        rt_providers::CompanyId::Anthropic => "anthropic".into(),
        rt_providers::CompanyId::OpenAi => "openai".into(),
        rt_providers::CompanyId::Google => "google".into(),
        rt_providers::CompanyId::Local => "local".into(),
    }
}
