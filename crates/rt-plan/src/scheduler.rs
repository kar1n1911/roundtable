use rt_infra::{Context, Result};
use rt_protocol::*;
use rt_providers::{config::{company, Configs}, profile};
use std::collections::BTreeMap;
pub const RESERVE: f64 = 25.;
pub const FLOOR: f64 = 10.;
pub const FRESH: f64 = 90.;
pub type Quotas = BTreeMap<String, QuotaReading>;
pub fn allowed(remaining: f64, cost: f64, started: bool) -> bool {
    if started { remaining - cost >= FLOOR } else { remaining >= FRESH || remaining - cost >= RESERVE }
}
pub fn kind(task: &PlanTaskSpec) -> TaskKind {
    if task.files.is_empty() {
        TaskKind::Design
    } else if task.files.iter().all(|path| path.ends_with(".md") || path.ends_with(".txt")) {
        TaskKind::Docs
    } else {
        TaskKind::Implement
    }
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
    members
        .iter()
        .filter(|member| member.health == MemberHealth::Ok && eligible(member, quotas, kind, author, started))
        .max_by_key(|member| {
            let distinct = author.is_some_and(|owner| other_company(configs, owner, member));
            (profile(&member.runtime).skill[&kind] * 100.) as i32 + 30 * i32::from(distinct)
        })
}
fn other_company(configs: &Configs, one: &MemberRecord, two: &MemberRecord) -> bool {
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
    let remaining = quotas.get(&member.who).map_or(50., |quota| quota.remaining_percent);
    allowed(remaining, profile(&member.runtime).cost[&kind], started)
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
    let ready = assign_with_config(members, quotas, kind, author, started, configs);
    let resting: Vec<_> = members
        .iter()
        .filter(|m| m.health == MemberHealth::Cooldown && eligible(m, quotas, kind, author, started))
        .collect();
    let distinct = |member: &MemberRecord| author.is_none_or(|owner| other_company(configs, owner, member));
    // A missing quota is no reason to accept a reviewer from the company of the author.
    let waits_for_other = !ready.is_some_and(distinct) && resting.iter().any(|m| distinct(m));
    match ready {
        Some(member) if !waits_for_other => Choice::Ready(member),
        _ => resting
            .into_iter()
            .filter(|m| !waits_for_other || distinct(m))
            .min_by_key(|m| m.sleep_until.unwrap_or(i64::MAX))
            .map_or(Choice::Missing, Choice::Resting),
    }
}
pub fn worker_for<'a>(
    members: &'a [MemberRecord],
    quotas: &Quotas,
    task: &PlanTaskSpec,
    started: bool,
) -> Option<&'a MemberRecord> {
    if task.owner.is_empty() {
        return assign(members, quotas, kind(task), None, started);
    }
    let designated = members.iter().find(|peer| peer.who == task.owner)?;
    assign(std::slice::from_ref(designated), quotas, kind(task), None, started)
}
#[derive(Default, Debug)]
pub struct Forecast {
    pub minutes: f64,
    pub cost: BTreeMap<String, f64>,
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
    let mut finishes = BTreeMap::new();
    let mut available = BTreeMap::new();
    let mut result = Forecast::default();
    for index in crate::schema::order(graph)? {
        let task = &graph.tasks[index];
        let work = kind(task);
        let worker = worker_for(members, quotas, task, false).context("没有可用执行者")?;
        let reviewer =
            assign_with_config(members, quotas, TaskKind::Review, Some(worker), false, configs)
                .context("没有可用复核者")?;
        let mut time = task.deps.iter().map(|id| finishes[id]).fold(0., f64::max);
        for (member, kind) in [(worker, work), (reviewer, TaskKind::Review)] {
            let base = profile(&member.runtime);
            time = time.max(*available.get(&member.who).unwrap_or(&0.)) + base.minutes[&kind];
            available.insert(member.who.clone(), time);
            *result.cost.entry(member.who.clone()).or_default() += base.cost[&kind];
        }
        finishes.insert(task.id.clone(), time);
        result.minutes = result.minutes.max(time);
    }
    Ok(result)
}
