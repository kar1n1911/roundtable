use crate::{checkpoint::Resting, prompt_budget::*};
use rt_infra::{Context, Result, ensure, storage::Report};
use rt_protocol::*;
use serde::{Deserialize, Serialize};
pub const SKIPPED: &str = "【覆盖不完整】";
pub fn advance(phase: StudyPhase, mode: WorkflowMode, documents: &[PublishedDocument]) -> StudyPhase {
    use StudyPhase::*;
    match phase {
        Answer if mode == WorkflowMode::Quick => Summary,
        Answer => Review,
        Review
            if mode == WorkflowMode::Full
                || documents
                    .iter()
                    .any(|doc| !doc.body.trim_start().starts_with("[OK]") || doc.body.contains("[DISPUTE]")) =>
        {
            Verify
        }
        Review | Verify => Summary,
        Summary => Done,
        terminal => terminal,
    }
}
/// Serializes only what the room may see. The skipped fields go into the checkpoint.
#[derive(Serialize, Deserialize)]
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
    #[serde(default)]
    pub reasons: std::collections::BTreeMap<String, String>,
    pub incomplete: bool,
    #[serde(skip)]
    pub materials: Materials,
    #[serde(skip)]
    pub published: Vec<Report>,
    /// Answers of the unfinished stage. Never part of a prompt or a snapshot.
    #[serde(skip)]
    pub answers: Materials,
    #[serde(skip)]
    pub resting: Vec<Resting>,
    /// Everyone who ever held a seat. The position decides the label, so a replacement gets a new one.
    #[serde(skip)]
    pub roster: Vec<String>,
}
impl Study {
    pub fn seats(&self) -> Vec<String> {
        if self.phase == StudyPhase::Summary {
            vec![self.editor.clone()]
        } else {
            self.participants.clone()
        }
    }
    /// Seats that have to be asked now.
    pub fn missing(&self) -> Vec<String> {
        let held = |name: &String| {
            self.answers.contains_key(name)
                || self.failed.contains(name)
                || self.resting.iter().any(|seat| seat.who == *name)
        };
        self.seats().into_iter().filter(|name| !held(name)).collect()
    }
    pub fn complete(&self) -> bool {
        self.seats().iter().all(|name| self.answers.contains_key(name))
    }
    /// Gives a failed or resting seat another chance.
    pub fn retry(&mut self, name: &str) -> bool {
        self.reasons.remove(name);
        let held = self.failed.len() + self.resting.len();
        self.failed.retain(|failed| failed != name);
        self.resting.retain(|seat| seat.who != name);
        self.failed.len() + self.resting.len() < held
    }
    /// Closes the stage for a seat without an answer.
    pub fn skip(&mut self, name: &str) -> bool {
        if self.answers.contains_key(name) || !self.seats().iter().any(|seat| seat == name) {
            return false;
        }
        self.retry(name);
        self.incomplete = true;
        self.answers.insert(name.into(), SKIPPED.into());
        true
    }
    pub fn advance(&mut self, report: Report) {
        self.phase = advance(self.phase, self.mode, &report.documents);
        self.published.push(report);
        self.answers.clear();
        self.resting.clear();
        self.failed.clear();
        self.reasons.clear();
    }
    /// Gives the open seat of `former` to `name`, who keeps their own identity.
    pub fn replace(&mut self, former: &str, name: &str) -> Result<()> {
        ensure!(self.resting.iter().any(|seat| seat.who == former), "等待的席位已变化");
        // The summary is no blind answer, so another participant can write it.
        let editing = self.phase == StudyPhase::Summary && self.participants.iter().any(|who| who == name);
        if !editing {
            ensure!(
                !self.roster.iter().any(|who| who == name),
                "该成员已参与本轮盲审，不能再占一个席位，请选择其他成员"
            );
            let index = self
                .participants
                .iter()
                .position(|who| who == former)
                .context("席位不存在")?;
            ensure!(self.roster.len() < 26, "参与者过多");
            self.participants[index] = name.into();
            self.roster.push(name.into());
        }
        if self.editor == former {
            self.editor = name.into();
        }
        self.retry(former);
        Ok(())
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
    pub fn report(&self) -> Report {
        let documents = self
            .seats()
            .into_iter()
            .filter_map(|who| {
                let mut body = self.answers.get(&who)?.clone();
                if self.phase == StudyPhase::Summary && self.incomplete && !body.starts_with(SKIPPED) {
                    body = format!("{SKIPPED}\n{body}");
                }
                let index = self.roster.iter().position(|name| name == &who)?;
                Some(PublishedDocument {
                    label: char::from(b'A' + index as u8).to_string(),
                    who,
                    body,
                })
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
