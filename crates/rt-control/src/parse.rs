use crate::crd::*;
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::Value;

type Accepted = Result<(&'static str, &'static str)>;

pub fn value(raw: &str) -> Value {
    raw.match_indices('{')
        .find_map(|(i, _)| {
            serde_json::Deserializer::from_str(&raw[i..])
                .into_iter::<Value>()
                .next()?
                .ok()
        })
        .unwrap_or_default()
}
fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| s.as_str().map(String::from))
        .collect()
}
pub fn verdict(v: &Value) -> Result<&str> {
    let verdict = v["verdict"].as_str().context("缺少审阅结论")?;
    ensure!(matches!(verdict, "OK" | "DISPUTE"), "审阅结论无效");
    Ok(verdict)
}

pub fn proposal(s: &mut RunSnapshot, i: usize, raw: String, ms: u64) -> Accepted {
    let v = value(&raw);
    if raw.trim_start().starts_with('{') || raw.trim_start().starts_with("```json") {
        ensure!(
            ["thesis", "markdown"]
                .iter()
                .any(|key| v[*key].as_str().is_some_and(|s| !s.trim().is_empty())),
            "缺少提案内容"
        );
    }
    let status = s.proposals[i].update();
    status.phase = "Submitted".into();
    status.thesis = v["thesis"]
        .as_str()
        .unwrap_or_else(|| raw.lines().find(|l| !l.trim().is_empty()).unwrap_or(&raw))
        .into();
    status.proposed_tasks = strings(&v["proposedTasks"]);
    status.raw_markdown = v["markdown"].as_str().unwrap_or(&raw).into();
    status.duration_ms = ms;
    Ok(("Submitted", "Proposal"))
}

pub fn critique(s: &mut RunSnapshot, j: usize, i: usize, raw: String, ms: u64) -> Accepted {
    let v = value(&raw);
    let n = &s.nodes[j];
    let c = PeerCritique {
        reviewer: n.meta.name.clone(),
        reviewer_company: n.spec.company.clone(),
        target_peer: s.proposals[i].spec.peer.clone(),
        verdict: verdict(&v)?.into(),
        agreements: strings(&v["agreements"]),
        disputes: strings(&v["disputes"]),
        raw_text: raw,
        duration_ms: ms,
    };
    s.rfc.update().critiques.push(c);
    Ok(("Critiqued", "Rfc"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contract {
    agreements: Vec<String>,
    disputes_resolved: Vec<DisputeResolution>,
    shared_contract: String,
    work_items: Vec<Task>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    name: String,
    #[serde(flatten)]
    spec: WorkItemSpec,
}

pub fn rfc(s: &mut RunSnapshot, j: usize, raw: &str, ms: u64) -> Accepted {
    let contract: Contract = serde_json::from_value(value(raw))?;
    ensure!(
        (2..=3).contains(&contract.work_items.len()) && !contract.shared_contract.trim().is_empty(),
        "需要统一契约和 2 到 3 个任务"
    );
    ensure!(
        !contract.disputes_resolved.is_empty() || s.rfc.status.critiques.iter().all(|c| c.disputes.is_empty()),
        "缺少争议裁决"
    );
    let mut tasks = contract.work_items;
    let mut items = Vec::<WorkItem>::new();
    while !tasks.is_empty() {
        let index = tasks
            .iter()
            .position(|t| t.spec.deps.iter().all(|d| items.iter().any(|w| &w.meta.name == d)))
            .context("依赖成环或引用了未知任务")?;
        let task = tasks.remove(index);
        ensure!(
            !task.name.trim().is_empty()
                && !task.spec.contract.trim().is_empty()
                && !task.spec.scope.trim().is_empty()
                && !task.spec.title.trim().is_empty()
                && items.iter().all(|w| w.meta.name != task.name),
            "任务重复或字段为空"
        );
        items.push(WorkItem::new(
            "WorkItem",
            &task.name,
            task.spec,
            WorkItemStatus {
                phase: "Open".into(),
                ..Default::default()
            },
        ));
    }
    s.work_items = items;
    let status = s.rfc.update();
    status.phase = "Ratified".into();
    status.shared_contract = contract.shared_contract;
    status.synthesized_by = s.nodes[j].meta.name.clone();
    status.duration_ms = ms;
    status.agreements = contract.agreements;
    status.disputes_resolved = contract.disputes_resolved;
    s.charter.update().phase = "ExecutingWork".into();
    Ok(("Ratified", "Rfc"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Document {
    executive_summary: String,
    unified_markdown: String,
    lineage: Vec<SectionLineage>,
}

pub fn delivery(s: &mut RunSnapshot, j: usize, raw: &str, ms: u64) -> Accepted {
    let mut doc: Document = serde_json::from_value(value(raw))?;
    ensure!(
        !doc.executive_summary.trim().is_empty()
            && !doc.unified_markdown.trim().is_empty()
            && !doc.lineage.is_empty(),
        "缺少交付内容或来源"
    );
    for section in &mut doc.lineage {
        ensure!(
            !section.heading.is_empty() && !section.source_work_items.is_empty(),
            "章节缺少来源"
        );
        section.verified_by.clear();
        for source in &section.source_work_items {
            let w = s
                .work_items
                .iter()
                .find(|w| &w.meta.name == source)
                .context("未知交付来源")?;
            if let Some(review) = w.status.attempts.last().and_then(|a| a.review.as_ref())
                && review.verdict == "OK"
                && !section.verified_by.contains(&review.reviewer)
            {
                section.verified_by.push(review.reviewer.clone());
            }
        }
    }
    *s.delivery.update() = DeliveryStatus {
        phase: "Completed".into(),
        unified_by: s.nodes[j].meta.name.clone(),
        executive_summary: doc.executive_summary,
        unified_markdown: doc.unified_markdown,
        lineage: doc.lineage,
        duration_ms: ms,
        absent_seats: crate::waiting::absent(&s.events),
    };
    Ok(("Unified", "Delivery"))
}
