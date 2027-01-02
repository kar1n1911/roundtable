use crate::{
    ControlPlane, RoomSettings, Stage,
    crd::*,
    run_state::{initial, now},
};
use anyhow::{Context, Result, bail, ensure};
use std::{collections::HashSet, sync::Arc};

/// Saved with a waiting run, so the change still applies after a restart.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub(crate) struct Revision {
    pub kind: String,
    pub id: String,
    pub instruction: String,
    pub baseline: serde_json::Value,
    pub index: usize,
}

impl Revision {
    pub fn applies(&self, stage: Stage, i: usize) -> bool {
        match self.kind.as_str() {
            "proposal" => stage == Stage::Proposal && i == self.index,
            "rfc" => stage == Stage::Rfc,
            "unpassed" => {
                matches!(stage, Stage::Work | Stage::Finalize) && !self.baseline[i].is_null()
            }
            "work_item" => matches!(stage, Stage::Work | Stage::Finalize) && i == self.index,
            "delivery" => stage == Stage::Delivery,
            _ => false,
        }
    }

    fn reset_work(&self, s: &mut RunSnapshot) {
        let direct = |i: usize| self.applies(Stage::Work, i);
        let mut affected: HashSet<_> = s
            .work_items
            .iter()
            .enumerate()
            .filter(|(i, _)| direct(*i))
            .map(|(_, w)| w.meta.name.clone())
            .collect();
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
        for (i, w) in s.work_items.iter_mut().enumerate() {
            if affected.contains(&w.meta.name) {
                w.meta.generation += 1;
                if direct(i)
                    && self.kind == "unpassed"
                    && let Some(review) = w.status.attempts.last().and_then(|a| a.review.as_ref())
                    && review.verdict != "OK"
                    && !review.critique.trim().is_empty()
                {
                    w.spec
                        .contract
                        .push_str(&format!("\n[上次复核意见]: {}", review.critique));
                }
                if direct(i) && !self.instruction.is_empty() {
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
                if !self.instruction.is_empty() {
                    s.charter
                        .spec
                        .goal
                        .push_str(&format!("\n[用户修订要求]: {}", self.instruction));
                }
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
            "work_item" | "unpassed" => {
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

// Keep the original indices so each worker sees only its own prior attempts.
fn unpassed_baselines(run: &RunSnapshot) -> Result<serde_json::Value> {
    let previous: Vec<_> = run
        .work_items
        .iter()
        .map(|w| {
            let contested = w
                .status
                .attempts
                .last()
                .and_then(|a| a.review.as_ref())
                .is_some_and(|r| r.verdict != "OK");
            (w.status.phase != "Integrated" || contested).then_some(w)
        })
        .collect();
    ensure!(previous.iter().any(Option::is_some), "没有未通过的工作项");
    Ok(serde_json::to_value(previous)?)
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
        let instruction = instruction.trim();
        ensure!(
            matches!(kind, "unpassed" | "charter") || !instruction.is_empty(),
            "修订要求不能为空"
        );
        ensure!(self.active_id().is_none(), "该房间已有运行中的任务");
        let mut s = self.snapshot(run_id)?;
        ensure!(
            !s.running
                && (s.waiting.is_some()
                    || matches!(s.charter.status.phase.as_str(), "Completed" | "Failed")),
            "请选择已结束的运行"
        );
        let (index, baseline) = if kind == "unpassed" {
            ensure!(id == "work_items", "无效工作项目标");
            (0, unpassed_baselines(&s)?)
        } else {
            let target = s.target(kind, id)?;
            (target.index, target.content)
        };
        let revision = Revision {
            kind: kind.into(),
            id: id.into(),
            instruction: instruction.into(),
            baseline,
            index,
        };
        s.nodes = self.revision_nodes(settings, Some(&s.run_id), nodes)?;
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
        s.waiting = None;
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
mod tests;
