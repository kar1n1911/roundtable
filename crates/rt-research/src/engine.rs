use crate::prompt_budget::*;
use rt_infra::{Result, storage::Report};
use rt_protocol::*;
use serde::Serialize;
pub const SKIPPED: &str = "【覆盖不完整】";
pub fn advance(phase: StudyPhase, mode: WorkflowMode, documents: &[PublishedDocument]) -> StudyPhase {
    use StudyPhase::*;
    match phase {
        Answer if mode == WorkflowMode::Quick => Summary,
        Answer => Review,
        Review
            if mode == WorkflowMode::Full
                || documents.iter().any(|doc| {
                    !doc.body.trim_start().starts_with("[OK]") || doc.body.contains("[DISPUTE]")
                }) =>
        {
            Verify
        }
        Review | Verify => Summary,
        Summary => Done,
        terminal => terminal,
    }
}
#[derive(Serialize)]
pub struct Study {
    pub room: String,
    pub round: String,
    pub question: String,
    pub phase: StudyPhase,
    pub mode: WorkflowMode,
    pub participants: Vec<String>,
    pub editor: String,
    pub budget: usize,
    pub recover: bool,
    pub source: Option<ContinuationSource>,
    pub rationale: String,
    pub failed: Vec<String>,
    pub incomplete: bool,
    #[serde(skip)]
    pub materials: Materials,
    #[serde(skip)]
    pub published: Vec<Report>,
}
impl Study {
    pub fn seats(&self) -> Vec<String> {
        if self.phase == StudyPhase::Summary {
            vec![self.editor.clone()]
        } else {
            self.participants.clone()
        }
    }
    pub fn prompt(&self, member: &str) -> Result<String> {
        let mut inputs = self.materials.clone();
        for report in &self.published {
            inputs.extend(anonymous(&report.phase, &report.documents, self.phase, member));
        }
        let goal = match self.phase {
            StudyPhase::Answer => "独立回答，提供证据。",
            StudyPhase::Review => "匿名审查其他答卷，无争议以 [OK] 开头，否则以 [DISPUTE] 开头。",
            StudyPhase::Verify => "独立核实争议并列出证据。",
            _ => "综合各阶段材料，交付最终报告，标明分歧与证据缺口。",
        };
        fit(&format!("{goal}不要署名。\n{}", self.question), &inputs, self.budget)
    }
    pub fn report(&self, answers: Materials) -> Report {
        let documents = self
            .seats()
            .into_iter()
            .filter_map(|who| {
                let mut body = answers.get(&who)?.clone();
                if self.phase == StudyPhase::Summary && self.incomplete && !body.starts_with(SKIPPED) {
                    body = format!("{SKIPPED}\n{body}");
                }
                let index = self.participants.iter().position(|name| name == &who)?;
                Some(PublishedDocument { label: char::from(b'A' + index as u8).to_string(), who, body })
            })
            .collect();
        Report {
            room: self.room.clone(),
            round: self.round.clone(),
            question: self.question.clone(),
            phase: self.phase.as_str().into(),
            documents,
            source: self.source.clone(),
        }
    }
}
