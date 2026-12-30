use crate::{
    ControlPlane, RoomSettings, Stage,
    crd::*,
    run_state::{initial, now},
};
use anyhow::{Context, Result, bail, ensure};
use std::{collections::HashSet, sync::Arc};

pub(crate) struct Revision {
    pub kind: String,
    pub id: String,
    pub instruction: String,
    pub baseline: serde_json::Value,
    index: usize,
}

impl Revision {
    pub fn applies(&self, stage: Stage, i: usize) -> bool {
        match self.kind.as_str() {
            "proposal" => stage == Stage::Proposal && i == self.index,
            "rfc" => stage == Stage::Rfc,
            "work_item" => matches!(stage, Stage::Work | Stage::Finalize) && i == self.index,
            "delivery" => stage == Stage::Delivery,
            _ => false,
        }
    }

    fn reset_work(&self, s: &mut RunSnapshot) {
        let mut affected = HashSet::from([self.id.clone()]);
        loop {
            let count = affected.len();
            for w in &s.work_items {
                if w.spec.deps.iter().any(|dep| affected.contains(dep)) {
                    affected.insert(w.meta.name.clone());
                }
            }
            if affected.len() == count {
                break;
            }
        }
        for w in &mut s.work_items {
            if affected.contains(&w.meta.name) {
                w.meta.generation += 1;
                if w.meta.name == self.id {
                    w.spec
                        .contract
                        .push_str(&format!("\n[用户修订要求]: {}", self.instruction));
                }
                *w.update() = WorkItemStatus {
                    phase: "Open".into(),
                    ..Default::default()
                };
            } else if matches!(w.status.phase.as_str(), "Claimed" | "InProgress") {
                // Interrupted runs have no surviving worker lease.
                w.update().phase = "Open".into();
                w.status.claimed_by = None;
            }
        }
    }

    fn reset(&self, s: &mut RunSnapshot) -> Result<()> {
        s.delivery.meta.generation += 1;
        *s.delivery.update() = DeliveryStatus {
            phase: "Pending".into(),
            ..Default::default()
        };
        if matches!(self.kind.as_str(), "charter" | "proposal" | "rfc") {
            s.work_items.clear();
            let critiques = if self.kind == "rfc" {
                std::mem::take(&mut s.rfc.status.critiques)
            } else {
                vec![]
            };
            s.rfc.spec.synthesizer_capable = s.nodes.iter().map(|n| n.meta.name.clone()).collect();
            s.rfc.meta.generation += 1;
            *s.rfc.update() = RfcStatus {
                phase: "WaitingProposals".into(),
                critiques,
                ..Default::default()
            };
        }
        let phase = match self.kind.as_str() {
            "charter" => {
                s.charter
                    .spec
                    .goal
                    .push_str(&format!("\n[用户修订要求]: {}", self.instruction));
                s.charter.meta.generation += 1;
                s.proposals =
                    initial(s.run_id.clone(), s.charter.spec.clone(), s.nodes.clone()).proposals;
                "Proposing"
            }
            "proposal" => {
                for (i, p) in s.proposals.iter_mut().enumerate() {
                    if i != self.index && p.status.phase == "Pending" {
                        p.update().phase = "Failed".into();
                    }
                }
                let p = &mut s.proposals[self.index];
                let preferred = s
                    .nodes
                    .iter()
                    .find(|n| n.meta.name == p.spec.peer)
                    .or_else(|| s.nodes.iter().find(|n| n.spec.company == p.spec.company))
                    .context("提案席位不可用")?;
                p.spec.company = preferred.spec.company.clone();
                p.spec.model = preferred.spec.model.clone();
                p.meta.generation += 1;
                *p.update() = ProposalStatus {
                    phase: "Pending".into(),
                    ..Default::default()
                };
                "Proposing"
            }
            "rfc" => {
                ensure!(
                    s.proposals.iter().any(|p| p.status.phase == "Submitted"),
                    "暂无已提交提案"
                );
                s.rfc.status.phase = "Synthesizing".into();
                "ConvergingRfc"
            }
            "work_item" => {
                self.reset_work(s);
                "ExecutingWork"
            }
            "delivery" => {
                ensure!(
                    !s.work_items.is_empty()
                        && s.work_items.iter().all(|w| w.status.phase == "Integrated"),
                    "工作项尚未完成"
                );
                s.delivery.status.phase = "Unifying".into();
                "Unifying"
            }
            _ => bail!("无效阶段"),
        };
        let generation = s.charter.meta.generation;
        *s.charter.update() = CharterStatus {
            phase: phase.into(),
            observed_generation: generation,
            started_at: now(),
            finished_at: None,
        };
        Ok(())
    }
}

impl ControlPlane {
    pub fn revise(
        self: &Arc<Self>,
        settings: &RoomSettings,
        run_id: Option<&str>,
        kind: &str,
        id: &str,
        instruction: &str,
        nodes: Option<Vec<String>>,
    ) -> Result<RunSnapshot> {
        ensure!(!instruction.trim().is_empty(), "修订要求不能为空");
        ensure!(self.active_id().is_none(), "该房间已有运行中的任务");
        let mut s = self.snapshot(run_id)?;
        ensure!(
            !s.running && matches!(s.charter.status.phase.as_str(), "Completed" | "Failed"),
            "请选择已结束的运行"
        );
        let target = s.target(kind, id)?;
        let revision = Revision {
            kind: kind.into(),
            id: id.into(),
            instruction: instruction.into(),
            baseline: target.content,
            index: target.index,
        };
        s.nodes = self.revision_nodes(settings, run_id, nodes)?;
        ensure!(!s.nodes.is_empty(), "没有可用节点");
        s.charter.spec.cwd = settings
            .project
            .clone()
            .unwrap_or(std::env::current_dir()?)
            .canonicalize()?
            .to_string_lossy()
            .into();
        s.parent_run_id = Some(s.run_id);
        s.run_id = uuid::Uuid::new_v4().to_string();
        s.revised_target = Some(format!("{kind}:{id}"));
        s.running = true;
        s.events.clear();
        s.explanations.clear();
        revision.reset(&mut s)?;
        let permission = if s.charter.spec.kind == "project_analysis" {
            rt_protocol::WorkspacePermission::Read
        } else {
            settings.permission
        };
        self.launch(s, settings, permission, Some(revision))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn downstream_closure_does_not_depend_on_storage_order() {
        let mut s = initial("test".into(), CharterSpec::default(), vec![]);
        for (name, deps) in [
            ("end", vec!["mid"]),
            ("sibling", vec!["root"]),
            ("mid", vec!["edit"]),
            ("edit", vec!["root"]),
            ("root", vec![]),
        ] {
            s.work_items.push(WorkItem::new(
                "WorkItem",
                name,
                WorkItemSpec {
                    deps: deps.into_iter().map(String::from).collect(),
                    ..Default::default()
                },
                WorkItemStatus {
                    phase: "Integrated".into(),
                    final_markdown: name.into(),
                    ..Default::default()
                },
            ));
        }
        let revision = Revision {
            kind: "work_item".into(),
            id: "edit".into(),
            instruction: "check".into(),
            baseline: serde_json::Value::Null,
            index: 3,
        };
        let original = s.work_items.clone();
        revision.reset_work(&mut s);
        for i in [0, 2, 3] {
            let item = &s.work_items[i];
            assert_eq!(item.meta.generation, 2);
            assert!(item.status.final_markdown.is_empty());
            assert_eq!(item.status.phase, "Open");
        }
        assert_eq!(s.work_items[1], original[1]);
        assert_eq!(s.work_items[4], original[4]);
    }
}
