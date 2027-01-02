//! Rebuild account pressure from immutable call history. Member shares stay separate.
use crate::task_profile::Features;
use rt_protocol::*;
use rt_providers::{profile, quota::account_key};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub who: String,
    pub model: String,
    pub account: String,
    pub kind: String,
    pub calls: u32,
    pub elapsed_ms: u64,
    pub load: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verdict: Option<String>,
}
pub fn account(m: &MemberRecord) -> String {
    account_key(&m.provider, &m.model, m.port)
}
pub fn factor(kind: TaskKind, weight: f64) -> f64 {
    if kind == TaskKind::Review {
        (1. + weight) / 2.
    } else {
        weight
    }
}
pub fn cost(m: &MemberRecord, kind: TaskKind, weight: f64) -> u64 {
    (profile(&m.runtime).cost[&kind].max(3.) * factor(kind, weight) * 100.).round() as u64
}
impl Work {
    pub fn new(m: &MemberRecord, task: Option<Features>, review: bool) -> Self {
        let kind = if review {
            TaskKind::Review
        } else {
            task.map_or(TaskKind::Design, Features::kind)
        };
        let role = match (task, review) {
            (None, false) => "draft",
            (None, true) => "draft_review",
            (Some(_), true) => "review",
            (Some(_), false) => "implement",
        };
        Self {
            who: m.who.clone(),
            model: m.model.clone(),
            account: account(m),
            kind: role.into(),
            calls: 1,
            elapsed_ms: 0,
            load: cost(m, kind, task.map_or(1., |t| t.weight)),
            verdict: None,
        }
    }
}
#[derive(Default, Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkloadShare {
    pub who: String,
    pub drafted: u32,
    pub implemented: u32,
    pub reviewed: u32,
    pub share: u32,
}
#[derive(Default)]
struct Contribution {
    load: u64,
    drafted: u32,
    reviewed: BTreeSet<String>,
}
#[derive(Default)]
pub struct Ledger {
    accounts: BTreeMap<String, (i64, [i64; 2], usize)>,
    members: BTreeMap<String, Contribution>,
    workers: BTreeMap<String, String>,
    reviewers: BTreeMap<String, u32>,
    pub reviews: u32,
    sequence: usize,
}
impl Ledger {
    pub fn add(&mut self, id: &str, w: &Work) {
        self.sequence += 1;
        let (total, roles, last) = self.accounts.entry(w.account.clone()).or_default();
        *total += w.load as i64;
        roles[usize::from(w.kind.ends_with("review"))] += w.load as i64;
        *last = self.sequence;
        let member = self.members.entry(w.who.clone()).or_default();
        member.load += w.load;
        match w.kind.as_str() {
            "draft" => member.drafted += w.calls,
            "implement" => {
                self.workers.insert(id.into(), w.who.clone());
            }
            "review" if w.verdict.is_some() => {
                member.reviewed.insert(id.into());
            }
            _ => {}
        }
    }
    pub fn assign_review(&mut self, who: &str) {
        *self.reviewers.entry(who.into()).or_default() += 1;
        self.reviews += 1;
    }
    pub fn count(&self, who: &str) -> u32 {
        self.reviewers.get(who).copied().unwrap_or_default()
    }
    pub fn pressure(&self, m: &MemberRecord, review: bool) -> (i64, i64, usize) {
        let (total, roles, last) = self.accounts.get(&account(m)).copied().unwrap_or_default();
        (total, roles[usize::from(review)], last)
    }
    pub fn derive(drafting: &[Work], rows: &[Value], graph: &PlanGraphSpec, members: &[MemberRecord]) -> Self {
        let mut ledger = Self::default();
        for w in drafting {
            ledger.add("", w);
        }
        for row in rows {
            let Some(id) = row["id"].as_str() else { continue };
            if let Some(name) = row["reviewer"].as_str() {
                ledger.assign_review(name);
            }
            for attempt in row["attempts"].as_array().into_iter().flatten() {
                if let Some(items) = attempt["work"].as_array() {
                    for value in items {
                        if let Ok(work) = Work::deserialize(value) {
                            ledger.add(id, &work);
                        }
                    }
                } else if let Some(m) = members.iter().find(|m| row["worker"] == m.who)
                    && let Some(task) = graph.tasks.iter().find(|t| t.id == id)
                {
                    ledger.add(id, &Work::new(m, Some(Features::new(task)), false));
                }
            }
            if row["state"] == "dropped" {
                ledger.workers.remove(id);
            }
        }
        ledger
    }
    pub fn shares(&self) -> Vec<WorkloadShare> {
        let total = self.members.values().map(|m| m.load).sum::<u64>().max(1);
        let mut shares: Vec<_> = self
            .members
            .iter()
            .map(|(who, m)| WorkloadShare {
                who: who.clone(),
                drafted: m.drafted,
                implemented: self.workers.values().filter(|w| *w == who).count() as u32,
                reviewed: m.reviewed.len() as u32,
                share: (m.load * 100 / total) as u32,
            })
            .collect();
        // Largest remainders keep integer percentages at exactly 100.
        let remaining = 100 - shares.iter().map(|s| s.share).sum::<u32>();
        shares.sort_by_key(|s| std::cmp::Reverse(self.members[&s.who].load * 100 % total));
        for share in shares.iter_mut().take(remaining as usize) {
            share.share += 1;
        }
        shares.sort_by_key(|s| std::cmp::Reverse(s.share));
        shares
    }
}
