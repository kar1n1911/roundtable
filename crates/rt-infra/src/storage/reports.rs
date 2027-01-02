use super::{RoomsRepo, rooms_repo::record};
use crate::{Context, Result, ensure};
use rt_protocol::*;
use rusqlite::params;
#[derive(serde::Serialize, serde::Deserialize, Debug)]
pub struct Report {
    pub room: String,
    pub round: String,
    pub question: String,
    pub phase: String,
    pub documents: Vec<PublishedDocument>,
    pub source: Option<ContinuationSource>,
}
impl RoomsRepo {
    /// `roster` names everyone who held a seat in this round, which fixes the labels. `seats` is how
    /// many of them answer in one stage. Publishing a stage again changes nothing.
    pub fn publish_research_batch(&self, report: &Report, roster: &[String], seats: usize) -> Result<()> {
        let Report { room, round, question, phase, documents, source } = report;
        ensure!(matches!(phase.as_str(), "answer" | "review" | "verify" | "summary"), "阶段无效");
        let count = if phase == "summary" { 1 } else { seats };
        ensure!(seats >= 2 && (seats..=26).contains(&roster.len()) && documents.len() == count, "阶段尚未完成");
        let mut docs = documents.clone();
        let mut seen = std::collections::HashSet::new();
        for doc in &mut docs {
            let index = roster.iter().position(|name| name == &doc.who).context("未知成员")?;
            ensure!(seen.insert(index) && !doc.body.trim().is_empty(), "阶段尚未完成");
            doc.label = char::from(b'A' + index as u8).to_string();
        }
        docs.sort_by_key(|doc| doc.label.clone());
        let mut connection = self.0.lock();
        let transaction = connection.transaction()?;
        let saved = transaction.execute(
            "INSERT OR IGNORE INTO reports VALUES(?,?,?,?,?)",
            params![round, phase, room, question, serde_json::to_string(&docs)?],
        )?;
        if saved == 0 {
            return Ok(());
        }
        if let Some(link) = source {
            transaction.execute(
                "INSERT OR IGNORE INTO research_links VALUES(?,?,?,?,?)",
                params![room, round, link.round, link.phase, serde_json::to_value(link.kind)?.as_str()],
            )?;
        }
        if phase == "answer" {
            record(&transaction, room, DEFAULT_USER_NAME, "question", question, None)?;
        }
        for doc in docs {
            let preview = format!("{} · {:.350}", doc.label, doc.body);
            record(&transaction, room, &doc.who, phase, &preview, None)?;
        }
        Ok(transaction.commit()?)
    }
    pub fn list_reports(&self, room: &str, round: Option<&str>) -> Result<Vec<Report>> {
        let connection = self.0.lock();
        let mut query = connection.prepare(
            "SELECT r.round,r.phase,r.question,r.documents,l.parent,l.phase,l.kind
             FROM reports r LEFT JOIN research_links l ON l.room=r.room AND l.round=r.round
             WHERE r.room=?1 AND (?2 IS NULL OR r.round=?2) ORDER BY r.rowid",
        )?;
        let mut rows = query.query(params![room, round])?;
        let mut reports = vec![];
        while let Some(row) = rows.next()? {
            let source = if let Some(parent) = row.get::<_, Option<String>>(4)? {
                Some(ContinuationSource {
                    round: parent,
                    phase: row.get(5)?,
                    kind: serde_json::from_value(row.get::<_, String>(6)?.into())?,
                })
            } else {
                None
            };
            reports.push(Report {
                room: room.into(),
                round: row.get(0)?,
                phase: row.get(1)?,
                question: row.get(2)?,
                documents: serde_json::from_str(&row.get::<_, String>(3)?)?,
                source,
            });
        }
        Ok(reports)
    }
    pub fn read_report_stage(&self, room: &str, round: &str, phase: &str) -> Result<Report> {
        self.list_reports(room, Some(round))?
            .into_iter()
            .find(|report| report.phase == phase)
            .context("未找到公开稿件")
    }
}
