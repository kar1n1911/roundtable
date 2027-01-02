//! Studies without a running process: they wait for quota, or the daemon stopped in between.
use super::{
    pause::{Pause, Streak},
    resume::Busy,
};
use crate::{AppService, draft_review::independent};
use anyhow::{Context, Result, ensure};
use rt_infra::storage::{CheckpointId, StudyLease};
use rt_plan::checkpoint::Seat;
use rt_protocol::*;
use rt_providers::config::{Configs, company};
use rt_research::{
    checkpoint::StudyCheckpoint,
    engine::Study,
    runner::Control,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

const STUDY_FILE: &str = "study.json";

/// What has to be unchanged when a study goes on, and how often it waited.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StudyTerms {
    pub project: Option<String>,
    pub seats: Vec<Seat>,
    pub waits: u32,
    pub first_wait_ms: i64,
}
#[derive(Deserialize)]
struct PausedStudy {
    study: StudyCheckpoint,
    terms: StudyTerms,
}
fn study_checkpoint(study: &Study) -> CheckpointId {
    CheckpointId { kind: WaitKind::Study, room: study.room.clone(), target: study.round.clone() }
}

impl AppService {
    pub(crate) fn study_terms(&self, study: &Study) -> Result<StudyTerms> {
        let members = self.configured_members(&study.room)?;
        let seats = members.iter().filter(|m| study.participants.contains(&m.who));
        Ok(StudyTerms {
            project: self.state.get_project_path(&study.room)?,
            seats: seats.map(Seat::from).collect(),
            ..Default::default()
        })
    }
    pub(crate) fn checkpoint_study(&self, study: &Study, terms: &StudyTerms) -> Result<()> {
        let saved = json!({"study":study.checkpoint(),"terms":terms});
        self.save_checkpoint(&study_checkpoint(study), STUDY_FILE, &saved)
    }
    /// Every answer is already saved. This adds the wait for the first account that returns.
    pub(crate) fn park_study(&self, study: &Study, terms: &mut StudyTerms, progressed: bool) -> Result<()> {
        let order = |limit: &QuotaLimit| (limit.billing, limit.reset_at_ms.unwrap_or(i64::MAX));
        let next = study.resting.iter().min_by_key(|seat| order(&seat.limit)).context("没有等待的席位")?;
        let pause = Pause {
            task_id: None,
            seats: vec![terms.seats.iter().find(|seat| seat.who == next.who).context("席位不存在")?.clone()],
            stage: study.phase.as_str().into(),
            error: next.error(),
            kept: if study.answers.is_empty() { vec![] } else { vec!["answers".into()] },
        };
        let streak = Streak {
            waits: &mut terms.waits,
            first_wait_ms: &mut terms.first_wait_ms,
            progressed,
        };
        let wait = self.wait_for((&study.room, WaitKind::Study, &study.round), &pause, streak)?;
        self.checkpoint_study(study, terms)?;
        self.state.save_wait(&wait)
    }

    fn load_study(&self, room: &str, round: &str) -> Result<(Study, StudyTerms)> {
        let shown = self.state.load_study_state::<Value>(room)?.unwrap_or_default();
        ensure!(shown["round"] == round, "轮次已变化");
        ensure!(shown["phase"] != StudyPhase::Cancelled.as_str(), "研究已结束");
        let id = CheckpointId { kind: WaitKind::Study, room: room.into(), target: round.into() };
        let saved: PausedStudy = self.load_checkpoint(&id, STUDY_FILE)?;
        Ok((saved.study.restore(self.board.list_reports(room, Some(round))?)?, saved.terms))
    }
    fn check_study(&self, study: &Study, terms: &StudyTerms, skipped: Option<&str>) -> Result<()> {
        ensure!(self.state.get_project_path(&study.room)? == terms.project, "项目已更换，没有继续");
        let seats: Vec<_> = terms.seats.iter().filter(|seat| Some(seat.who.as_str()) != skipped).cloned().collect();
        self.check_seats(&study.room, &seats)
    }
    /// Call this while holding the room.
    fn take_study(&self, room: &str) -> Result<StudyLease> {
        ensure!(!self.room_busy(room), Busy);
        Ok(self.state.study_lease(room).map_err(|_| Busy)?)
    }

    pub(super) async fn resume_study(&self, wait: &QuotaWait, manual: bool, now: i64) -> Result<()> {
        let _guard = self.room_lock(&wait.room).lock_owned().await;
        let lease = self.take_study(&wait.room)?;
        ensure!(self.find_wait(&wait.room, &wait.id)?.state == WaitState::Resuming, "等待记录已变化");
        let (mut study, mut terms) = self.load_study(&wait.room, &wait.target)?;
        self.check_study(&study, &terms, None)?;
        study.failed.clear();
        study.resting.clear();
        if manual {
            terms.waits = 0;
            self.state.wake_quota(&wait.quota_key, now)?;
        }
        self.run_study(study, terms, lease)?;
        // Does nothing if the study already waits again under a new id.
        self.state.remove_wait(&wait.room, &wait.id)?;
        Ok(())
    }

    /// Skips or retries a seat while nothing runs. A skip that completes the stage moves the study
    /// on. Otherwise the remaining seats keep waiting.
    pub(crate) async fn control_idle_study(&self, room: &str, round: &str, control: Control) -> Result<()> {
        let waits = self.state.quota_waits(Some(room))?;
        let wait = waits.into_iter().find(|wait| wait.kind == WaitKind::Study && wait.target == round);
        if let (Control::Retry(_), Some(wait)) = (&control, &wait) {
            let now = chrono::Utc::now().timestamp_millis();
            return self.resume_wait(room, &wait.id, true, now).await.map(drop);
        }
        let _guard = self.room_lock(room).lock_owned().await;
        let lease = self.take_study(room)?;
        let (mut study, mut terms) = self.load_study(room, round).context("没有在研任务")?;
        let skipped = match &control {
            Control::Skip(name) => {
                ensure!(study.skip(name), "该席位已交卷或不存在");
                Some(name.as_str())
            }
            Control::Retry(_) => {
                study.failed.clear();
                study.resting.clear();
                None
            }
        };
        self.check_study(&study, &terms, skipped)?;
        terms.waits = 0;
        self.run_study(study, terms, lease)?;
        if let Some(wait) = wait {
            self.state.remove_wait(room, &wait.id)?;
        }
        Ok(())
    }
    /// Cancels a study that no process runs, together with everything it kept.
    pub(crate) fn cancel_idle_study(&self, room: &str, round: &str) -> Result<()> {
        let lease = self.state.study_lease(room);
        let _lease = lease.context("研究在另一个进程中运行，请在发起它的客户端中取消")?;
        self.state.cancel_active_study(room, round)?;
        self.remove_waits(room, WaitKind::Study)?;
        self.drop_checkpoints(room, WaitKind::Study, None);
        Ok(())
    }

    pub(super) fn replace_in_study(
        &self,
        wait: &QuotaWait,
        member: &MemberRecord,
        members: &[MemberRecord],
        configs: &Configs,
    ) -> Result<()> {
        let _lease = self.take_study(&wait.room)?;
        let (mut study, mut terms) = self.load_study(&wait.room, &wait.target)?;
        let before = companies(&terms.seats, configs);
        study.replace(&wait.who, &member.who)?;
        terms.seats.retain(|seat| study.participants.contains(&seat.who) && seat.who != member.who);
        let taken = terms.seats.iter().filter_map(|seat| members.iter().find(|m| seat.matches(m)));
        for other in taken {
            ensure!(
                independent(configs, other, member),
                "{} 与席位 {} 使用相同的模型，不能作为独立观点，请选择其他成员",
                member.who,
                other.who
            );
        }
        terms.seats.push(Seat::from(member));
        ensure!(
            companies(&terms.seats, configs) >= before.min(2),
            "换成该成员后只剩一家公司，请选择其他公司的成员"
        );
        self.checkpoint_study(&study, &terms)
    }
}
fn companies(seats: &[Seat], configs: &Configs) -> usize {
    let names: HashSet<_> = seats.iter().map(|seat| company(configs, &seat.runtime, &seat.model)).collect();
    names.len()
}
