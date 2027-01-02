use rt_infra::{Context, Result};
use rt_protocol::*;
use rt_providers::{
    config::{Configs, company},
    profile,
};
use std::collections::BTreeMap;
pub const RESERVE: f64 = 25.;
pub const FLOOR: f64 = 10.;
pub const FRESH: f64 = 90.;
pub type Quotas = BTreeMap<String, QuotaReading>;
pub fn allowed(remaining: f64, cost: f64, started: bool) -> bool {
    if started {
        remaining - cost >= FLOOR
    } else {
        remaining >= FRESH || remaining - cost >= RESERVE
    }
}
pub fn kind(task: &PlanTaskSpec) -> TaskKind {
    Features::new(task).kind()
}
pub fn assign<'a>(
    members: &'a [MemberRecord],
    quotas: &Quotas,
    kind: TaskKind,
    author: Option<&MemberRecord>,
    started: bool,
) -> Option<&'a MemberRecord> {
    assign_with_config(members, quotas, kind, author, started, &Configs::new())
}
pub fn assign_with_config<'a>(
    members: &'a [MemberRecord],
    quotas: &Quotas,
    kind: TaskKind,
    author: Option<&MemberRecord>,
    started: bool,
    configs: &Configs,
) -> Option<&'a MemberRecord> {
    match choose(members, quotas, kind, author, started, configs) {
        Choice::Ready(m) => Some(m),
        _ => None,
    }
}
pub fn other_company(configs: &Configs, one: &MemberRecord, two: &MemberRecord) -> bool {
    company(configs, &one.runtime, &one.model) != company(configs, &two.runtime, &two.model)
}
/// Everything except the health, which a cooldown changes only for a while.
fn eligible(
    member: &MemberRecord,
    quotas: &Quotas,
    kind: TaskKind,
    author: Option<&MemberRecord>,
    started: bool,
) -> bool {
    if member.paused
        || member.excluded
        || author.is_some_and(|owner| owner.who == member.who)
        || author.is_none() && !matches!(member.runtime.as_str(), "codex" | "claude" | "agy")
        || member.runtime == "orca-session"
    {
        return false;
    }
    quotas
        .get(&member.who)
        .is_none_or(|quota| allowed(quota.remaining_percent, profile(&member.runtime).cost[&kind], started))
}
/// Waiting helps only when somebody suitable exists.
#[derive(Debug)]
pub enum Choice<'a> {
    Ready(&'a MemberRecord),
    /// Suitable, but the account rests. The first one to return.
    Resting(&'a MemberRecord),
    Missing,
}
pub fn choose<'a>(
    members: &'a [MemberRecord],
    quotas: &Quotas,
    kind: TaskKind,
    author: Option<&MemberRecord>,
    started: bool,
    configs: &Configs,
) -> Choice<'a> {
    Terms {
        quotas,
        configs,
        ledger: &Ledger::default(),
        features: None,
        started,
    }
    .pick(members, kind, author, None)
}
use crate::{
    balance::{self, Ledger, Work, WorkloadShare},
    task_profile::Features,
};
pub struct Terms<'a> {
    pub quotas: &'a Quotas,
    pub configs: &'a Configs,
    pub ledger: &'a Ledger,
    pub features: Option<Features>,
    pub started: bool,
}
impl Terms<'_> {
    pub fn pick<'a>(
        &self,
        members: &'a [MemberRecord],
        kind: TaskKind,
        author: Option<&MemberRecord>,
        preferred: Option<&str>,
    ) -> Choice<'a> {
        let mut pool: Vec<_> = members
            .iter()
            .filter(|m| {
                matches!(m.health, MemberHealth::Ok | MemberHealth::Cooldown)
                    && eligible(m, self.quotas, kind, author, self.started)
            })
            .collect();
        if let Some(owner) = author
            && pool.iter().any(|m| other_company(self.configs, owner, m))
        {
            pool.retain(|m| other_company(self.configs, owner, m));
        }
        let resting = pool
            .iter()
            .copied()
            .filter(|m| m.health == MemberHealth::Cooldown)
            .min_by_key(|m| m.sleep_until.unwrap_or(i64::MAX));
        pool.retain(|m| m.health == MemberHealth::Ok);
        if let Some(member) = pool.iter().find(|m| Some(m.who.as_str()) == preferred) {
            return Choice::Ready(member);
        }
        let skill = |m: &MemberRecord| {
            self.features.map_or_else(
                || (profile(&m.runtime).skill[&kind] * 100.).round() as i64,
                |t| t.skill(&m.runtime, kind),
            )
        };
        let Some(best) = pool.iter().map(|m| skill(m)).max() else {
            return resting.map_or(Choice::Missing, Choice::Resting);
        };
        let gap = self.features.map_or(100, Features::gap);
        let review = kind == TaskKind::Review;
        let cap = (self.ledger.reviews + 1).div_ceil(2);
        let mut candidates = pool
            .into_iter()
            .filter(|m| {
                let diff = best - skill(m);
                diff <= gap && (!review || diff <= 15 || self.ledger.count(&m.who) < cap)
            })
            .map(|m| {
                let (load, role, last) = self.ledger.pressure(m, review);
                let projected = load + balance::cost(m, kind, self.features.map_or(1., |t| t.weight)) as i64;
                (m, projected, role, last, profile(&m.runtime).minutes[&kind] as i64)
            })
            .collect::<Vec<_>>();
        let min = candidates.iter().map(|c| c.1).min().unwrap_or_default();
        let role_min = candidates.iter().map(|c| c.2).min().unwrap_or_default();
        let fastest = candidates.iter().map(|c| c.4).min().unwrap_or_default();
        candidates.sort_by_key(|&(m, total, role, last, minutes)| {
            let score = 100 * skill(m)
                - (total - min + 1) / 2
                - (role - role_min + 2) / 5
                - 100 * (minutes - fastest).min(15);
            (-score, total, role, last, &m.who)
        });
        candidates.first().map_or(Choice::Missing, |c| Choice::Ready(c.0))
    }
}
pub fn worker_for<'a>(
    members: &'a [MemberRecord],
    quotas: &Quotas,
    task: &PlanTaskSpec,
    started: bool,
) -> Option<&'a MemberRecord> {
    let members = owner(members, task)?;
    match (Terms {
        quotas,
        configs: &Configs::new(),
        ledger: &Ledger::default(),
        features: Some(Features::new(task)),
        started,
    })
    .pick(members, kind(task), None, None)
    {
        Choice::Ready(m) => Some(m),
        _ => None,
    }
}
fn owner<'a>(members: &'a [MemberRecord], task: &PlanTaskSpec) -> Option<&'a [MemberRecord]> {
    if task.owner.is_empty() {
        Some(members)
    } else {
        members.iter().find(|m| m.who == task.owner).map(std::slice::from_ref)
    }
}
#[derive(Default, Debug)]
pub struct Forecast {
    pub minutes: f64,
    pub cost: BTreeMap<String, f64>,
    pub planned: Vec<WorkloadShare>,
}
pub fn forecast(graph: &PlanGraphSpec, members: &[MemberRecord], quotas: &Quotas) -> Result<Forecast> {
    forecast_with_config(graph, members, quotas, &Configs::new())
}
pub fn forecast_with_config(
    graph: &PlanGraphSpec,
    members: &[MemberRecord],
    quotas: &Quotas,
    configs: &Configs,
) -> Result<Forecast> {
    forecast_with_history(graph, members, quotas, configs, &[])
}
pub fn forecast_with_history(
    graph: &PlanGraphSpec,
    members: &[MemberRecord],
    quotas: &Quotas,
    configs: &Configs,
    drafting: &[Work],
) -> Result<Forecast> {
    let mut ledger = Ledger::derive(drafting, &[], graph, members);
    let mut result = Forecast::default();
    for index in crate::schema::order(graph)? {
        let task = &graph.tasks[index];
        let features = Features::new(task);
        let terms = Terms {
            quotas,
            configs,
            ledger: &ledger,
            features: Some(features),
            started: false,
        };
        let Choice::Ready(worker) = terms.pick(
            owner(members, task).context("没有可用执行者")?,
            features.kind(),
            None,
            None,
        ) else {
            rt_infra::bail!("没有可用执行者")
        };
        let Choice::Ready(reviewer) = terms.pick(members, TaskKind::Review, Some(worker), None) else {
            rt_infra::bail!("没有可用复核者")
        };
        for (m, kind) in [(worker, features.kind()), (reviewer, TaskKind::Review)] {
            let p = profile(&m.runtime);
            result.minutes += p.minutes[&kind] * balance::factor(kind, features.weight);
            *result.cost.entry(m.who.clone()).or_default() += p.cost[&kind];
            let mut work = Work::new(m, Some(features), kind == TaskKind::Review);
            if kind == TaskKind::Review {
                ledger.assign_review(&m.who);
                work.verdict = Some("OK".into());
            }
            ledger.add(&task.id, &work);
        }
    }
    result.planned = ledger.shares();
    Ok(result)
}
