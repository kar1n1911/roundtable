use crate::{
    Stage::{self, *},
    crd::*,
};
use rt_protocol::TaskKind;
use rt_providers::{profile, quota::account_key};
use std::collections::HashMap;

fn weight(stage: Stage) -> i32 {
    match stage {
        Proposal | Work => 2,
        Rfc | Delivery => 3,
        _ => 1,
    }
}
pub(crate) struct Load(Vec<i32>);
impl Load {
    pub fn new(s: &RunSnapshot, ports: &HashMap<String, Option<u16>>, leases: &HashMap<usize, Stage>) -> Self {
        let keys: HashMap<_, _> = s
            .nodes
            .iter()
            .map(|n| {
                (
                    n.meta.name.as_str(),
                    account_key(
                        &n.spec.runtime,
                        &n.spec.model,
                        ports.get(&n.meta.name).copied().flatten(),
                    ),
                )
            })
            .collect();
        let mut loads = HashMap::new();
        let mut charge = |who: &str, stage| {
            if let Some(key) = keys.get(who) {
                *loads.entry(key).or_insert(0) += weight(stage);
            }
        };
        for (&i, &stage) in leases {
            if let Some(n) = s.nodes.get(i) {
                charge(&n.meta.name, stage);
            }
        }
        for p in &s.proposals {
            if p.status.phase == "Submitted" {
                charge(&p.spec.peer, Proposal);
            }
        }
        for c in &s.rfc.status.critiques {
            charge(&c.reviewer, Critique);
        }
        charge(&s.rfc.status.synthesized_by, Rfc);
        charge(&s.delivery.status.unified_by, Delivery);
        for w in &s.work_items {
            for a in &w.status.attempts {
                charge(&a.worker, Work);
                if let Some(r) = &a.review {
                    charge(&r.reviewer, Review);
                }
            }
            for (i, c) in w.status.consults.iter().enumerate() {
                if !c.reply.is_empty() {
                    charge(&c.to_peer, Consult);
                    let finalizing = leases.iter().any(|(j, stage)| {
                        *stage == Finalize && s.nodes[*j].status.active_lease.as_ref() == Some(&w.meta.name)
                    });
                    if i + 1 < w.status.consults.len() || w.status.phase != "Consulting" && !finalizing {
                        charge(&c.from_peer, Finalize);
                    }
                }
            }
        }
        Self(
            s.nodes
                .iter()
                .map(|n| loads.get(&keys[n.meta.name.as_str()]).copied().unwrap_or_default())
                .collect(),
        )
    }
    pub fn at(&self, i: usize) -> i32 {
        self.0[i]
    }
    pub fn synth(&self, s: &RunSnapshot, delivery: bool) -> Option<usize> {
        s.nodes
            .iter()
            .enumerate()
            .filter(|(_, n)| n.status.state == "Ready")
            .min_by_key(|(i, n)| {
                let p = profile(&n.spec.runtime);
                let [d, _, o, r] = TaskKind::ALL.map(|k| (100. * p.skill[&k]).round() as i32);
                let skill = if delivery {
                    40 * d + 30 * r + 30 * o
                } else {
                    65 * d + 35 * r
                };
                (
                    n.status.last_error.is_some(),
                    delivery && n.meta.name == s.rfc.status.synthesized_by,
                    500 * self.at(*i) - skill,
                    *i,
                )
            })
            .map(|(i, _)| i)
    }
}

pub fn independently_reviewed(a: &WorkAttempt) -> bool {
    a.review.as_ref().is_some_and(|r| {
        r.verdict == "OK"
            && !a.worker.trim().is_empty()
            && !r.reviewer.trim().is_empty()
            && r.reviewer != a.worker
            && !a.worker_company.trim().is_empty()
            && !r.reviewer_company.trim().is_empty()
            && !r.reviewer_company.trim().eq_ignore_ascii_case(a.worker_company.trim())
    })
}
