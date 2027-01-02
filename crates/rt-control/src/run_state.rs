use crate::{controllers::Engine, crd::*};
use anyhow::Result;

pub(crate) fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Micros, true)
}

/// Ends a run in `phase` and releases everything that was still in progress.
pub(crate) fn settle(s: &mut RunSnapshot, phase: &str, at: String) {
    s.running = false;
    s.waiting = None;
    for n in &mut s.nodes {
        if n.status.state == "Busy" {
            let status = n.update();
            status.active_lease = None;
            status.state = "Ready".into();
        }
    }
    for p in &mut s.proposals {
        if p.status.phase == "Running" {
            p.update().phase = "Failed".into()
        }
    }
    let status = s.charter.update();
    status.finished_at = Some(at);
    status.phase = phase.into();
}

/// Its process is gone, so nothing will ever finish this run. The file keeps the original state.
pub(crate) fn mark_orphaned(s: &mut RunSnapshot) {
    if s.waiting.is_some() {
        return;
    }
    let at = s
        .events
        .last()
        .map_or_else(|| s.charter.status.started_at.clone(), |e| e.at.clone());
    settle(s, "Failed", at.clone());
    s.events.push(ControlEvent {
        seq: s.events.len() as u64 + 1,
        at,
        level: "Warning".into(),
        reason: "Failed".into(),
        kind: "Charter".into(),
        object: "goal".into(),
        message: "控制面进程已退出，运行中断".into(),
    });
}

impl Engine {
    pub(crate) fn finish(&mut self, error: Option<String>) -> Result<()> {
        let phase = if error.is_some() {
            "Failed"
        } else {
            "Completed"
        };
        settle(&mut self.run, phase, now());
        let absent = &self.run.delivery.status.absent_seats;
        let done = if absent.is_empty() {
            "统一交付已完成".into()
        } else {
            format!("统一交付已完成，曾因额度不足缺席：{}", absent.join("、"))
        };
        self.event(phase, "Charter", "goal", &error.unwrap_or(done))
    }
}

pub(crate) fn initial(run_id: String, mut spec: CharterSpec, nodes: Vec<PeerNode>) -> RunSnapshot {
    if spec.kind.is_empty() {
        spec.kind = "goal".into();
    }
    let running = !run_id.is_empty();
    let proposals = nodes
        .iter()
        .map(|n| {
            Proposal::new(
                "Proposal",
                &format!("prop-{}", n.meta.name),
                ProposalSpec {
                    peer: n.meta.name.clone(),
                    company: n.spec.company.clone(),
                    model: n.spec.model.clone(),
                },
                ProposalStatus {
                    phase: "Pending".into(),
                    ..Default::default()
                },
            )
        })
        .collect();
    let synthesizer_capable = nodes.iter().map(|n| n.meta.name.clone()).collect();
    RunSnapshot {
        explanations: vec![],
        parent_run_id: None,
        revised_target: None,
        run_id,
        running,
        waiting: None,
        nodes,
        proposals,
        events: vec![],
        work_items: vec![],
        charter: Charter::new(
            "Charter",
            "goal",
            spec,
            CharterStatus {
                phase: if running { "Proposing" } else { "Idle" }.into(),
                observed_generation: u64::from(running),
                started_at: if running { now() } else { String::new() },
                finished_at: None,
            },
        ),
        rfc: Rfc::new(
            "Rfc",
            "shared",
            RfcSpec {
                synthesizer_capable,
            },
            RfcStatus {
                phase: "WaitingProposals".into(),
                ..Default::default()
            },
        ),
        delivery: Delivery::new(
            "Delivery",
            "result",
            DeliverySpec {
                unify_format: "Markdown".into(),
            },
            DeliveryStatus {
                phase: "Pending".into(),
                ..Default::default()
            },
        ),
    }
}
