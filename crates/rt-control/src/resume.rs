//! Continues or ends a waiting run. It keeps the id, the phase and every finished step.
use crate::{
    ControlPlane, RoomSettings,
    crd::*,
    lease::Lease,
    room::{model_of, usable},
    run_state::{now, settle},
    waiting::{Terms, rests},
};
use anyhow::{Context, Result, ensure};
use rt_protocol::WorkspacePermission::{self, *};
use rt_providers::config::{Configs, IDS};
use std::{collections::HashSet, sync::Arc};

/// Another run holds the room. The waiting one is still good.
#[derive(Debug, thiserror::Error)]
#[error("该房间已有运行中的任务")]
pub struct RoomBusy;

impl ControlPlane {
    /// `terms` come from the checkpoint. The present settings can only narrow them.
    pub fn resume(
        self: &Arc<Self>,
        settings: &RoomSettings,
        run_id: &str,
        mut terms: Terms,
    ) -> Result<RunSnapshot> {
        ensure!(self.idle(), RoomBusy);
        let lease = Lease::acquire(&self.dir, run_id).map_err(|_| RoomBusy)?;
        let mut run = self.parked(run_id)?;
        ensure!(terms.project == settings.project, "项目已更换，没有继续");
        let configs = rt_providers::config::load(&self.data_dir)?;
        for node in run.nodes.iter().filter(|n| n.status.state != "Degraded") {
            ensure!(
                unchanged(node, settings, &terms, &configs),
                "席位 {} 已移除、停用或更换模型，没有继续",
                node.meta.name
            );
        }
        terms.auto_mode &= settings.auto_mode;
        terms.permission = narrower(terms.permission, settings.permission);
        for node in run.nodes.iter_mut().filter(|n| n.status.state == "CoolingDown") {
            let status = node.update();
            status.state = "Ready".into();
            status.last_error = None;
        }
        run.waiting = None;
        run.running = true;
        self.record(&mut run, "Resumed", "Charter", "goal", "从等待处继续，已完成的步骤不重做")?;
        self.spawn(run.clone(), settings, terms, lease);
        Ok(run)
    }

    /// Gives the unfinished work of `former` to somebody else, who keeps their own name. What
    /// `former` already delivered stays theirs.
    pub fn replace_seat(
        &self,
        settings: &RoomSettings,
        run_id: &str,
        (former, node): (&str, PeerNode),
        terms: &mut Terms,
    ) -> Result<()> {
        let name = node.meta.name.clone();
        ensure!(self.idle(), RoomBusy);
        let _lease = Lease::acquire(&self.dir, run_id).map_err(|_| RoomBusy)?;
        let mut run = self.parked(run_id)?;
        ensure!(rests(&run.nodes, former), "等待的席位已变化");
        ensure!(run.nodes.iter().all(|n| n.meta.name != name), "该成员已在本次收敛中，请选择其他成员");
        let others = run.nodes.iter().filter(|n| n.meta.name != former && n.status.state != "Degraded");
        let companies: HashSet<_> = others.chain([&node]).map(|n| &n.spec.company).collect();
        ensure!(companies.len() > 1, "换成该成员后只剩一家公司，无法独立互评，请选择其他公司的成员");

        let index = run.nodes.iter().position(|n| n.meta.name == former).context("席位不存在")?;
        // Hosts look up authors by name, so the former seat stays in the list without any work.
        let old = run.nodes[index].update();
        old.state = "Degraded".into();
        old.last_error = Some(format!("额度不足，已由 {name} 接手"));
        for p in run.proposals.iter_mut().filter(|p| p.spec.peer == former && p.status.phase == "Pending") {
            p.meta.name = format!("prop-{name}");
            p.meta.generation += 1;
            p.spec = ProposalSpec {
                peer: name.clone(),
                company: node.spec.company.clone(),
                model: node.spec.model.clone(),
            };
        }
        run.rfc.spec.synthesizer_capable.push(name.clone());
        run.nodes.push(node);
        if settings.members.iter().any(|m| m.who == name) {
            terms.members.push(name.clone());
        }
        if let Some(waiting) = &mut run.waiting {
            waiting.who.clone_from(&name);
        }
        self.record(&mut run, "SeatReplaced", "PeerNode", former, &format!("由 {name} 接手未完成的步骤"))
    }

    /// Call this while holding the lease, which also keeps a live run from looking orphaned.
    fn parked(&self, run_id: &str) -> Result<RunSnapshot> {
        let run = self.snapshot(Some(run_id))?;
        // A crash right after the wait record was written leaves `running` behind, but no call.
        let drained = run.running && run.nodes.iter().all(|n| n.status.state != "Busy");
        ensure!(run.waiting.is_some() || drained, "运行已变化，没有继续");
        Ok(run)
    }

    /// Ends the waiting run because the user cancelled it.
    pub(crate) fn abandon(&self, run_id: &str) -> Result<RunSnapshot> {
        let _lease = Lease::acquire(&self.dir, run_id)?;
        self.end_waiting("用户取消")?;
        self.snapshot(Some(run_id))
    }
    /// Needs the lease of the room.
    pub(crate) fn end_waiting(&self, reason: &str) -> Result<()> {
        // A wait without its run is useless. The other way round the user can still cancel.
        self.forget();
        for row in self.runs()?.into_iter().filter(|row| row.waiting.is_some()) {
            let mut run = self.snapshot(Some(&row.run_id))?;
            settle(&mut run, "Failed", now());
            self.record(&mut run, "Failed", "Charter", "goal", reason)?;
        }
        Ok(())
    }
    /// Leftover files are swept later. They must not fail the work that replaced them.
    pub(crate) fn forget(&self) {
        if let Some(Err(error)) = self.parking.as_ref().map(|store| store.forget()) {
            eprintln!("清理收敛断点失败: {error:#}");
        }
    }
}

fn unchanged(node: &PeerNode, settings: &RoomSettings, terms: &Terms, configs: &Configs) -> bool {
    let (name, spec) = (&node.meta.name, &node.spec);
    if terms.members.contains(name) {
        return settings.members.iter().any(|m| {
            m.who == *name
                && m.runtime == spec.runtime
                && usable(m, configs)
                && model_of(m, configs) == spec.model
        });
    }
    match configs.get(&spec.runtime) {
        Some(cfg) => cfg.enabled && cfg.model(&spec.runtime) == spec.model,
        None => IDS.contains(&spec.runtime.as_str()),
    }
}
fn narrower(a: WorkspacePermission, b: WorkspacePermission) -> WorkspacePermission {
    match (a, b) {
        (Read, _) | (_, Read) => Read,
        (Workspace, _) | (_, Workspace) => Workspace,
        _ => Full,
    }
}
