//! Stops a run whose companies cannot check each other until a quota returns. A run that still has
//! two companies goes on and names the seats that were absent.
use crate::{Stage, controllers::Engine, crd::*, revision::Revision, run_state::now};
use anyhow::{Context, Result, bail};
use rt_protocol::WorkspacePermission;
use rt_providers::quota::QuotaExhausted;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
};

/// What a run was started with and the snapshot does not tell. Private, like the whole checkpoint.
#[derive(Clone, Serialize, Deserialize)]
pub struct Terms {
    pub auto_mode: bool,
    pub permission: WorkspacePermission,
    pub project: Option<PathBuf>,
    /// Seats that were members of the room. They have to be members when the run goes on.
    pub members: Vec<String>,
    pub(crate) revision: Option<Revision>,
}
/// The seat whose quota a run waits for.
pub struct Hold {
    pub who: String,
    pub runtime: String,
    pub model: String,
    pub stage: String,
    pub error: QuotaExhausted,
    /// Names of the finished parts, translated by the hosts.
    pub kept: Vec<String>,
    /// Some call succeeded since the run started or went on.
    pub progressed: bool,
}
/// Keeps waiting runs of one room. Without it a run fails when its quota runs out.
pub trait Parking: Send + Sync {
    /// Saves the checkpoint, then the wait record. Returns the id of the record.
    fn park(&self, run_id: &str, terms: &Terms, hold: &Hold) -> Result<String>;
    /// Ends the wait of the room and deletes its checkpoints.
    fn forget(&self) -> Result<()>;
}

pub(crate) fn available(node: &PeerNode) -> bool {
    matches!(node.status.state.as_str(), "Ready" | "Busy")
}
fn cooling(node: &PeerNode) -> bool {
    node.status.state == "CoolingDown"
}
pub(crate) fn rests(nodes: &[PeerNode], name: &str) -> bool {
    nodes.iter().any(|n| n.meta.name == name && cooling(n))
}
fn companies(nodes: &[PeerNode]) -> HashSet<&str> {
    let usable = nodes.iter().filter(|n| available(n));
    usable.map(|n| n.spec.company.as_str()).collect()
}
/// Permanent failures do not count. Nothing would come back to wait for.
fn too_few(nodes: &[PeerNode]) -> bool {
    nodes.iter().any(cooling) && companies(nodes).len() < 2
}
/// The seat whose return gives the run a second company, or the first one to return.
fn awaited<'a>(nodes: &'a [PeerNode], limits: &HashMap<String, Limit>) -> Option<&'a PeerNode> {
    let mut resting: Vec<_> = nodes.iter().filter(|n| cooling(n)).collect();
    resting.sort_by_key(|n| {
        let limit = limits.get(&n.meta.name).map(|limit| &limit.0);
        limit.map_or((true, i64::MAX), |l| (l.billing, l.reset_at_ms.unwrap_or(i64::MAX)))
    });
    let mut present = companies(nodes);
    let enough = resting.iter().find(|n| {
        present.insert(&n.spec.company);
        present.len() > 1
    });
    enough.or(resting.first()).copied()
}
/// Seats that the result has to name.
pub(crate) fn absent(events: &[ControlEvent]) -> Vec<String> {
    let absences = events.iter().filter(|e| e.reason == "SeatAbsent");
    absences.map(|e| e.object.clone()).collect()
}

/// Why a seat rests, and the step it could not finish.
pub(crate) type Limit = (QuotaExhausted, Stage);

impl Engine {
    /// A revised proposal needs its own author. Everything else needs two companies.
    pub(crate) fn must_wait(&self) -> bool {
        too_few(&self.run.nodes) || self.missing_author().is_some()
    }
    fn missing_author(&self) -> Option<&str> {
        let change = self.terms.revision.as_ref().filter(|r| r.kind == "proposal")?;
        let proposal = &self.run.proposals[change.index];
        let peer = proposal.spec.peer.as_str();
        (proposal.status.phase == "Pending" && rests(&self.run.nodes, peer)).then_some(peer)
    }

    /// Takes a seat out until its quota returns. Its work goes back as if it had not started.
    pub(crate) fn cool(&mut self, peer: usize, step: (Stage, usize, &str), limit: QuotaExhausted) -> Result<()> {
        let (stage, item, object) = step;
        self.release(stage, item, "Pending");
        let node = self.run.nodes[peer].update();
        node.state = "CoolingDown".into();
        let notice = limit.notice();
        node.last_error = Some(notice.clone());
        let name = self.run.nodes[peer].meta.name.clone();
        self.limits.insert(name.clone(), (limit, stage));
        self.event("NodeCoolingDown", "PeerNode", &name, &format!("{stage:?} {object}: {notice}"))
    }

    /// Called before steps in which a resting seat could have taken part.
    pub(crate) fn note_absences(&mut self) -> Result<()> {
        let known = absent(&self.run.events);
        let missing = self.run.nodes.iter().filter(|n| cooling(n) && !known.contains(&n.meta.name));
        for name in missing.map(|n| n.meta.name.clone()).collect::<Vec<_>>() {
            self.event("SeatAbsent", "PeerNode", &name, "额度不足，其余公司继续，结果会注明该席位缺席")?;
        }
        Ok(())
    }

    /// Call this only after every running call has returned.
    pub(crate) fn park(&mut self) -> Result<()> {
        let author = self.missing_author();
        let node = match self.run.nodes.iter().find(|n| Some(n.meta.name.as_str()) == author) {
            Some(node) => node,
            None => awaited(&self.run.nodes, &self.limits).context("没有等待的席位")?,
        };
        let name = node.meta.name.clone();
        let (error, stage) = self.limits.get(&name).context("没有额度记录")?.clone();
        let Some(store) = self.plane.parking.clone() else {
            bail!("{name} {}", error.notice());
        };
        let hold = Hold {
            who: name.clone(),
            runtime: node.spec.runtime.clone(),
            model: node.spec.model.clone(),
            stage: format!("{stage:?}").to_lowercase(),
            kept: kept(&self.run),
            progressed: self.progressed,
            error,
        };
        let wait_id = store.park(&self.run.run_id, &self.terms, &hold)?;
        self.run.running = false;
        self.run.waiting = Some(RunWaiting {
            wait_id,
            who: hold.who,
            stage: hold.stage,
            since: now(),
            reset_at_ms: hold.error.reset_at_ms,
        });
        let message = format!("{name} {}。已完成的部分保留，恢复后在原处继续", hold.error.notice());
        self.event("QuotaWaiting", "Charter", "goal", &message)
    }
}

fn kept(run: &RunSnapshot) -> Vec<String> {
    let parts = [
        ("proposals", run.proposals.iter().any(|p| p.status.phase == "Submitted")),
        ("critiques", !run.rfc.status.critiques.is_empty()),
        ("contract", run.rfc.status.phase == "Ratified"),
        ("work_items", run.work_items.iter().any(|w| !w.status.attempts.is_empty())),
    ];
    parts.iter().filter(|part| part.1).map(|part| part.0.into()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(name: &str, company: &str, state: &str) -> PeerNode {
        let spec = PeerNodeSpec { company: company.into(), ..Default::default() };
        let status = PeerNodeStatus { state: state.into(), ..Default::default() };
        PeerNode::new("PeerNode", name, spec, status)
    }

    #[test]
    fn two_companies_are_needed_while_one_can_return() {
        let a = |state| node("a", "one", state);
        let b = |state| node("b", "two", state);
        let twin = node("twin", "one", "Ready");
        assert!(too_few(&[a("Ready"), b("CoolingDown"), twin.clone()]));
        assert!(too_few(&[a("Degraded"), b("CoolingDown")]));
        assert!(!too_few(&[a("Ready"), b("Degraded"), twin]));
        assert!(!too_few(&[a("Busy"), b("Ready"), node("c", "three", "CoolingDown")]));
    }

    #[test]
    fn waits_for_the_seat_that_brings_another_company() {
        let limit = |reset_at_ms, billing| {
            let limit = rt_protocol::QuotaLimit { reset_at_ms, billing, ..Default::default() };
            (QuotaExhausted::new(limit, ""), Stage::Work)
        };
        let nodes = [
            node("a", "one", "Ready"),
            node("twin", "one", "CoolingDown"),
            node("b", "two", "CoolingDown"),
            node("c", "three", "CoolingDown"),
        ];
        let mut limits = HashMap::from([
            ("twin".to_string(), limit(Some(1), false)),
            ("b".to_string(), limit(None, true)),
            ("c".to_string(), limit(Some(9), false)),
        ]);
        assert_eq!(awaited(&nodes, &limits).unwrap().meta.name, "c");
        limits.insert("b".into(), limit(Some(5), false));
        assert_eq!(awaited(&nodes, &limits).unwrap().meta.name, "b");
        assert_eq!(awaited(&nodes[..2], &limits).unwrap().meta.name, "twin");
    }
}
