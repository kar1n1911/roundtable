use rt_infra::{Context, Result, ensure};
use rt_protocol::*;
use std::{collections::HashSet, path::Path};
pub fn safe_path(root: &Path, path: &str) -> Result<()> {
    ensure!(!path.contains(['\\', ':', '\0', '\r', '\n']) && !path.starts_with('-'), "非法路径 {path}");
    let mut current = root.to_owned();
    for part in path.split('/') {
        let lower = part.to_lowercase();
        ensure!(
            !part.is_empty()
                && !part.ends_with(['.', ' '])
                && !matches!(lower.as_str(), ".git" | ".roundtable-checks")
                && !lower.starts_with(".env"),
            "保留路径 {path}"
        );
        current.push(part);
        match current.symlink_metadata() {
            Ok(metadata) => ensure!(!metadata.is_symlink(), "禁止符号链接 {path}"),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}
pub fn order(graph: &PlanGraphSpec) -> Result<Vec<usize>> {
    let mut sorted = Vec::new();
    let mut done = HashSet::new();
    while sorted.len() < graph.tasks.len() {
        let (index, task) = graph
            .tasks
            .iter()
            .enumerate()
            .find(|(_, task)| !done.contains(&task.id) && task.deps.iter().all(|dep| done.contains(dep)))
            .context("依赖缺失、重复任务或循环依赖")?;
        done.insert(&task.id);
        sorted.push(index);
    }
    Ok(sorted)
}
fn overlap(left: &str, right: &str) -> bool {
    let left = left.to_lowercase();
    let right = right.to_lowercase();
    left == right || left.starts_with(&format!("{right}/")) || right.starts_with(&format!("{left}/"))
}
fn conflicts(left: &PlanTaskSpec, right: &PlanTaskSpec) -> bool {
    left.files.iter().any(|file| right.files.iter().chain(&right.inputs).any(|other| overlap(file, other)))
        || right.files.iter().any(|file| left.inputs.iter().any(|other| overlap(file, other)))
}
fn validate_task(root: &Path, task: &PlanTaskSpec) -> Result<()> {
    ensure!(
        rt_infra::storage::valid_name(&task.id)
            && !task.title.trim().is_empty()
            && !task.acceptance.trim().is_empty(),
        "任务说明不完整"
    );
    for path in task.files.iter().chain(&task.inputs) {
        safe_path(root, path)?;
    }
    ensure!(task.checks.len() <= 4, "验收项过多");
    for check in &task.checks {
        ensure!(
            !check.name.trim().is_empty()
                && !check.script.trim().is_empty()
                && check.script.chars().count() <= 4000
                && !check.script.contains('\0'),
            "检查无效"
        );
    }
    Ok(())
}
pub fn validate(root: &Path, graph: &mut PlanGraphSpec, auto_dependencies: bool) -> Result<()> {
    ensure!(
        (1..=24).contains(&graph.tasks.len()) && !graph.goal.trim().is_empty(),
        "计划需包含目标和 1–24 项任务"
    );
    for task in &graph.tasks {
        validate_task(root, task)?;
    }
    let sorted = order(graph)?;
    let mut ancestors = vec![HashSet::<String>::new(); sorted.len()];
    for (position, &index) in sorted.iter().enumerate() {
        let mut preceding = HashSet::new();
        for &previous in sorted[..position].iter().rev() {
            let prior = &graph.tasks[previous];
            let id = prior.id.clone();
            if preceding.contains(&id) {
                continue;
            }
            if !graph.tasks[index].deps.contains(&id) {
                if !conflicts(prior, &graph.tasks[index]) {
                    continue;
                }
                ensure!(auto_dependencies, "并行读写冲突 {id} 与 {}", graph.tasks[index].id);
                graph.tasks[index].deps.push(id.clone());
            }
            preceding.insert(id);
            preceding.extend(ancestors[previous].iter().cloned());
        }
        ancestors[index] = preceding;
    }
    Ok(())
}
pub fn spec_hash(spec: &PlanGraphSpec, base: &str, runner: &str) -> Result<String> {
    use sha2::{Digest, Sha256};
    Ok(hex::encode(Sha256::digest(serde_json::to_vec(&(spec, base, runner))?)))
}
