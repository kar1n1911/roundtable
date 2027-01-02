use crate::{ControlPlane, crd::*, seats};
use anyhow::{Context, Result, ensure};
use rt_protocol::{MemberRecord, WorkspacePermission};
use std::{path::PathBuf, sync::Arc};

pub type Notify = Arc<dyn Fn(&str) + Send + Sync>;

#[derive(Default)]
pub struct RoomSettings {
    pub auto_mode: bool,
    pub members: Vec<MemberRecord>,
    pub permission: WorkspacePermission,
    pub project: Option<PathBuf>,
}

impl ControlPlane {
    fn configured(
        configs: &rt_providers::config::Configs,
        ids: Vec<String>,
    ) -> Result<Vec<PeerNode>> {
        let mut nodes = seats::nodes(ids, configs)?;
        nodes.retain(|n| configs.get(&n.spec.runtime).is_none_or(|cfg| cfg.enabled));
        for n in &mut nodes {
            if let Some(cfg) = configs.get(&n.spec.runtime) {
                n.spec.model = cfg.model(&n.spec.runtime);
                n.spec.company = company(configs, &n.spec.runtime, &n.spec.model);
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
        let active = pinned(settings, &configs);
        if active.is_empty() {
            return Self::configured(&configs, vec!["claude".into(), "codex".into()]);
        }
        active.into_iter().map(|m| member_node(&configs, m)).collect()
    }
    /// The seat a member or a provider takes when the user names it.
    pub fn named_seat(
        &self,
        settings: &RoomSettings,
        who: &str,
    ) -> Result<PeerNode> {
        let configs = rt_providers::config::load(&self.data_dir)?;
        if let Some(member) = settings.members.iter().find(|m| m.who == who) {
            ensure!(usable(member, &configs), "该成员已停用");
            return member_node(&configs, member);
        }
        let node = Self::configured(&configs, vec![who.into()])?.pop();
        node.context("该供应商已停用")
    }
}

impl ControlPlane {
    /// Who recomputes a changed stage. Without an explicit choice or seats of the room, the run
    /// keeps its own models. Empty when all of them have been disabled or removed since.
    pub fn revision_nodes(
        &self,
        settings: &RoomSettings,
        run_id: Option<&str>,
        explicit: Option<Vec<String>>,
    ) -> Result<Vec<PeerNode>> {
        let configs = rt_providers::config::load(&self.data_dir)?;
        if explicit.is_some() || !pinned(settings, &configs).is_empty() {
            return self.resolve_nodes(settings, explicit);
        }
        let mut nodes = self.snapshot(run_id)?.nodes;
        nodes.retain(|n| match configs.get(&n.spec.runtime) {
            Some(cfg) => cfg.enabled,
            None => rt_providers::config::IDS.contains(&n.spec.runtime.as_str()),
        });
        let ready = |n: PeerNode| {
            let status = PeerNodeStatus {
                state: "Ready".into(),
                ..Default::default()
            };
            PeerNode::new("PeerNode", &n.meta.name, n.spec, status)
        };
        Ok(nodes.into_iter().map(ready).collect())
    }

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

pub(crate) fn usable(m: &MemberRecord, configs: &rt_providers::config::Configs) -> bool {
    !m.paused
        && !m.excluded
        && !m.runtime.is_empty()
        && configs.get(&m.runtime).is_none_or(|cfg| cfg.enabled)
}
pub(crate) fn model_of(m: &MemberRecord, configs: &rt_providers::config::Configs) -> String {
    if m.model.trim().is_empty() {
        return configs.get(&m.runtime).cloned().unwrap_or_default().model(&m.runtime);
    }
    m.model.clone()
}
fn member_node(configs: &rt_providers::config::Configs, m: &MemberRecord) -> Result<PeerNode> {
    let model = model_of(m, configs);
    Ok(PeerNode::new(
        "PeerNode",
        &m.who,
        PeerNodeSpec {
            runtime: m.runtime.clone(),
            company: company(configs, &m.runtime, &model),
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
}

/// The seats set by hand. A single one cannot converge, so it does not count.
fn pinned<'a>(
    settings: &'a RoomSettings,
    configs: &rt_providers::config::Configs,
) -> Vec<&'a MemberRecord> {
    let active: Vec<_> = settings
        .members
        .iter()
        .filter(|m| usable(m, configs))
        .collect();
    if active.len() < 2 { vec![] } else { active }
}

fn company(configs: &rt_providers::config::Configs, runtime: &str, model: &str) -> String {
    match rt_providers::config::company(configs, runtime, model) {
        rt_providers::CompanyId::Other(id) => id.to_lowercase(),
        rt_providers::CompanyId::Anthropic => "anthropic".into(),
        rt_providers::CompanyId::OpenAi => "openai".into(),
        rt_providers::CompanyId::Google => "google".into(),
        rt_providers::CompanyId::Local => "local".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{MockExecutor, RunRequest};

    fn names(run: &RunSnapshot) -> Vec<&str> {
        run.nodes.iter().map(|n| n.meta.name.as_str()).collect()
    }

    #[tokio::test]
    async fn revision_keeps_the_models_of_its_run() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let config = dir.path().join("providers.local.json");
        std::fs::write(
            &config,
            r#"{"mine":{"custom":true,"kind":"cli","label":"Mine","company":"Acme","binaryPath":"/bin/cat","defaultModel":"m1"}}"#,
        )?;
        let plane = Arc::new(ControlPlane::new(dir.path().into(), Arc::new(MockExecutor)));
        let request = RunRequest {
            goal: "验证缓存收益".into(),
            nodes: Some(vec!["mine:architect".into(), "agy".into()]),
            ..Default::default()
        };
        let base = plane.start(request)?;
        plane.wait(&base.run_id).await?;
        let room = RoomSettings::default();
        let id = Some(base.run_id.as_str());

        let revised = plane.revise(&room, id, "rfc", "shared", "只看 p95", None)?;
        assert_eq!(names(&revised), ["mine-architect", "agy"]);
        assert_eq!(revised.nodes[0].spec, base.nodes[0].spec);
        for n in &revised.nodes {
            assert_eq!(n.status.state, "Ready");
            assert!(n.status.active_lease.is_none() && n.status.completed_calls == 0);
        }
        plane.wait(&revised.run_id).await?;

        let chosen = plane.revise(&room, id, "rfc", "shared", "换人", Some(vec!["codex".into()]))?;
        assert_eq!(names(&chosen), ["codex"]);
        plane.wait(&chosen.run_id).await?;

        // Disabled and removed providers drop out. The caller then has to name others.
        std::fs::write(&config, r#"{"agy":{"enabled":false}}"#)?;
        assert!(plane.revision_nodes(&room, id, None)?.is_empty());
        assert!(plane.revise(&room, id, "rfc", "shared", "再改", None).is_err());
        Ok(())
    }
}
