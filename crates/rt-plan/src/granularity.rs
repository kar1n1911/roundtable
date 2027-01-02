use crate::task_profile::{Features, Size};
use rt_protocol::PlanGraphSpec;
use std::collections::BTreeSet;

pub fn warnings(graph: &PlanGraphSpec) -> Vec<String> {
    let (mut large, small) = findings(graph);
    large.extend(small);
    large
}
/// What one resize can improve. Splitting a draft of 20 tasks could exceed the limit of 24, but
/// merging small ones cannot.
pub fn resize_reasons(graph: &PlanGraphSpec) -> Vec<String> {
    if graph.tasks.len() < 20 {
        return warnings(graph);
    }
    findings(graph).1.into_iter().collect()
}
/// Tasks that are too large, and the note about too many small ones.
fn findings(graph: &PlanGraphSpec) -> (Vec<String>, Option<String>) {
    let mut weights = graph.tasks.iter().map(|t| Features::new(t).weight).collect::<Vec<_>>();
    if weights.is_empty() {
        return (vec![], None);
    }
    weights.sort_by(f64::total_cmp);
    let n = weights.len();
    let median = (weights[n / 2] + weights[(n - 1) / 2]) / 2.;
    let mut small = vec![];
    let mut large = vec![];
    for task in &graph.tasks {
        let f = Features::new(task);
        if f.size == Size::S {
            small.push(task.id.clone());
        }
        if f.size == Size::L || f.weight > median * 2.5 {
            large.push(format!("{} 较大，涉及 {} 个文件", task.id, task.files.len()));
        }
    }
    let many = (n > 12 && small.len() * 2 > n).then(|| format!("小任务过多：{}", small.join("、")));
    (large, many)
}

fn files(graph: &PlanGraphSpec) -> BTreeSet<&String> {
    graph.tasks.iter().flat_map(|t| &t.files).collect()
}
pub fn preserves(old: &PlanGraphSpec, new: &PlanGraphSpec) -> bool {
    if files(old) != files(new)
        || old.repair_baseline != new.repair_baseline
        || old.constraints != new.constraints
        || old.goal != new.goal
        || old.coordinator != new.coordinator
    {
        return false;
    }
    let allowed: BTreeSet<_> = old.tasks.iter().flat_map(|t| t.files.iter().chain(&t.inputs)).collect();
    if new.tasks.iter().flat_map(|t| &t.inputs).any(|p| !allowed.contains(p)) {
        return false;
    }
    let mut checks: Vec<_> = new.tasks.iter().flat_map(|t| &t.checks).collect();
    for task in &old.tasks {
        if !new
            .tasks
            .iter()
            .any(|t| t.owner == task.owner && t.acceptance.contains(task.acceptance.trim()))
        {
            return false;
        }
        for check in &task.checks {
            let Some(i) = checks
                .iter()
                .position(|c| c.expect == check.expect && c.script == check.script)
            else {
                return false;
            };
            checks.swap_remove(i);
        }
    }
    new.tasks.iter().all(|t| {
        t.files.iter().all(|f| {
            old.tasks
                .iter()
                .any(|src| src.files.contains(f) && src.owner == t.owner)
        })
    })
}
