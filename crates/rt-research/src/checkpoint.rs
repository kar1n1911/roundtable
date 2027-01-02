//! Everything needed to go on with a study after a quota interruption or a restart. It holds answers
//! that the other seats must not see yet, so it only ever goes into a private checkpoint file.
use crate::{engine::Study, prompt_budget::Materials};
use rt_infra::{Result, ensure, storage::Report};
use rt_protocol::QuotaLimit;
use rt_providers::quota::QuotaExhausted;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// A seat that answers once its quota returns.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resting {
    pub who: String,
    pub key: String,
    pub limit: QuotaLimit,
}
impl Resting {
    pub fn new(who: String, error: &QuotaExhausted) -> Self {
        Self { who, key: error.key.clone(), limit: error.limit() }
    }
    pub fn error(&self) -> QuotaExhausted {
        QuotaExhausted { key: self.key.clone(), ..QuotaExhausted::new(self.limit, "") }
    }
}

#[derive(Deserialize)]
pub struct StudyCheckpoint {
    study: Study,
    materials: Materials,
    answers: Materials,
    resting: Vec<Resting>,
    roster: Vec<String>,
    /// Published stages by name. Their text is in the report table.
    published: Vec<String>,
}

impl Study {
    pub fn checkpoint(&self) -> Value {
        let published: Vec<_> = self.published.iter().map(|report| &report.phase).collect();
        json!({
            "study":self,"materials":self.materials,"answers":self.answers,
            "resting":self.resting,"roster":self.roster,"published":published
        })
    }
}
impl StudyCheckpoint {
    /// `reports` are the published stages of this round, in order. They can be one stage ahead,
    /// because a stage is published before the study moves on.
    pub fn restore(self, reports: Vec<Report>) -> Result<Study> {
        let mut study = self.study;
        study.materials = self.materials;
        study.answers = self.answers;
        study.resting = self.resting;
        study.roster = self.roster;
        let (known, newer): (Vec<_>, Vec<_>) =
            reports.into_iter().partition(|report| self.published.contains(&report.phase));
        ensure!(known.len() == self.published.len(), "已公开的阶段缺失，没有继续");
        study.published = known;
        for report in newer {
            ensure!(report.phase == study.phase.as_str(), "研究阶段已变化，没有继续");
            study.advance(report);
        }
        Ok(study)
    }
}
