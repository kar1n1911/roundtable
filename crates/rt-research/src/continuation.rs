use crate::prompt_budget::*;
use rt_infra::{Result, RoomsRepo, ensure};
use rt_protocol::*;
pub fn resolve(
    repo: &RoomsRepo,
    room: &str,
    source: &ContinuationSource,
    body: &str,
) -> Result<(String, Materials)> {
    use ContinuationKind::*;
    let instruction = match source.kind {
        Ask => {
            ensure!(!body.trim().is_empty(), "请填写追问");
            "追问，列出还需补充的证据"
        }
        Experiment => "设计可复现实验，区分计划与实测结果",
        Review => "独立核查上轮结论，列出证据和反例",
        Revise => "交付完整修订稿并列出改动与遗留问题",
    };
    ensure!(matches!(source.phase.as_str(), "answer" | "review" | "verify" | "summary"), "来源阶段无效");
    let report = repo.read_report_stage(room, &source.round, &source.phase)?;
    ensure!(!report.documents.is_empty(), "阶段未公开");
    let mut prior = anonymous(&source.phase, &report.documents, StudyPhase::Answer, "");
    prior.insert("原题".into(), report.question);
    Ok((format!("{instruction}\n{body}"), prior))
}
