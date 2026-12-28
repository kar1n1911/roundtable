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

impl RoomSettings {
    pub fn resolve(&self, explicit: Option<Vec<String>>) -> Result<Vec<PeerNode>> {
        if let Some(ids) = explicit {
            return seats::nodes(ids);
        }
        let active: Vec<_> = self
            .members
            .iter()
            .filter(|m| !m.paused && !m.excluded && !m.runtime.is_empty())
            .collect();
        if active.len() < 2 {
            return seats::nodes(vec!["claude".into(), "codex".into()]);
        }
        active
            .into_iter()
            .map(|m| {
                let model = if m.model.trim().is_empty() {
                    seats::default_model(&m.runtime).into()
                } else {
                    m.model.clone()
                };
                let company = match rt_providers::company(&m.runtime, &model) {
                    rt_providers::CompanyId::Other(id) => id.to_lowercase(),
                    rt_providers::CompanyId::Anthropic => "anthropic".into(),
                    rt_providers::CompanyId::OpenAi => "openai".into(),
                    rt_providers::CompanyId::Google => "google".into(),
                    rt_providers::CompanyId::Local => "local".into(),
                };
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
