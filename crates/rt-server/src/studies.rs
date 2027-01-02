use crate::{AppService, quota::studies::StudyTerms, service::request};
use anyhow::{Context, Result, ensure};
use rt_infra::storage::{Report, StudyLease};
use rt_protocol::{effort::WorkloadStage, *};
use rt_research::{
    continuation,
    engine::Study,
    runner::{self, Control, Ended},
    workflows,
};
use rt_team::staffing::*;
use serde_json::json;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
impl AppService {
    pub(crate) async fn research(&self, room: &str, action: ResearchCommand) -> Result<()> {
        match action {
            ResearchCommand::Start { .. } => self.start_study(room, action),
            ResearchCommand::Cancel { round, .. } => {
                let active = self.studies.lock().get(room).cloned();
                let Some((active, _, cancel)) = active else { return self.cancel_idle_study(room, &round) };
                ensure!(active == round, "轮次已变化");
                cancel.cancel();
                Ok(())
            }
            ResearchCommand::SkipSeat { round, member, .. } => self.steer(room, &round, Control::Skip(member)).await,
            ResearchCommand::RetrySeat { round, member, .. } => self.steer(room, &round, Control::Retry(member)).await,
        }
    }
    async fn steer(&self, room: &str, round: &str, control: Control) -> Result<()> {
        if !self.studies.lock().contains_key(room) {
            return self.control_idle_study(room, round, control).await;
        }
        self.steer_running(room, round, control).await
    }
    /// Tools use this directly, because only the user may continue work that stands still.
    pub(crate) async fn steer_running(&self, room: &str, round: &str, control: Control) -> Result<()> {
        let active = self.studies.lock().get(room).cloned();
        let (active, sender, _) = active.context("研究没有在运行，只有用户可以让它继续")?;
        ensure!(active == round, "轮次已变化");
        sender.send(control).await.map_err(|_| anyhow::anyhow!("研究已结束"))
    }
    fn select(
        &self,
        room: &str,
        mut topic: (TaskKind, usize),
        participants: &[String],
    ) -> Result<Selection> {
        if !participants.is_empty() {
            topic.1 = participants.len();
        }
        let peers = self.enabled_members(room)?;
        let configs = rt_providers::config::load(&self.data_dir)?;
        let selection = choose_with_config(&peers, &self.quota.read(), topic, participants, &configs)?;
        ensure!(selection.participants.len() <= 26, "参与者过多");
        Ok(selection)
    }
    fn budget(&self, room: &str, requested: Option<usize>, bytes: usize, count: usize) -> Result<usize> {
        let reads = self.project(room)?.is_some();
        Ok(requested.filter(|size| *size != 0).unwrap_or(fit_input_budget_kib(bytes, count, reads)))
    }
    fn prepare(&self, action: ResearchCommand) -> Result<Study> {
        let ResearchCommand::Start {
            room,
            mut question,
            mut participants,
            materials,
            workflow,
            continuation,
            budget_kib,
            recover,
        } = action
        else {
            unreachable!()
        };
        let inputs = materials_for(
            self,
            &room,
            &mut question,
            &mut participants,
            materials,
            workflow.as_ref(),
            continuation.as_ref(),
        )?;
        let mode = workflow.as_ref().map(|item| item.mode).unwrap_or_default();
        let topic = classify_study_topic(&question, mode);
        let selection = self.select(&room, topic, &participants)?;
        let requested = budget_kib.or(workflow.as_ref().map(|item| item.budget));
        let bytes = serde_json::to_vec(&inputs)?.len() + question.len();
        let count = selection.participants.len();
        let budget = self.budget(&room, requested, bytes, count)?;
        Ok(Study {
            room,
            round: uuid::Uuid::new_v4().to_string(),
            question,
            phase: StudyPhase::Answer,
            mode,
            roster: selection.participants.clone(),
            participants: selection.participants,
            editor: selection.editor,
            budget,
            recover,
            source: continuation,
            rationale: selection.rationale,
            failed: vec![],
            reasons: Default::default(),
            incomplete: false,
            materials: inputs,
            published: vec![],
            answers: Default::default(),
            resting: vec![],
        })
    }
    fn start_study(&self, room: &str, action: ResearchCommand) -> Result<()> {
        ensure!(!self.studies.lock().contains_key(room) && !self.plans.lock().contains_key(room), "房间忙");
        let lease = self.state.study_lease(room)?;
        let study = self.prepare(action)?;
        study.prompt(&study.editor)?;
        let round = study.round.clone();
        let terms = self.study_terms(&study)?;
        self.run_study(study, terms, lease)?;
        // The new round replaces one that still waited.
        for wait in self.state.quota_waits(Some(room))? {
            if wait.kind == WaitKind::Study && wait.target != round {
                self.state.remove_wait(room, &wait.id)?;
            }
        }
        self.drop_checkpoints(room, WaitKind::Study, Some(&round));
        Ok(())
    }
    /// Runs a new or restored study until it ends or has to wait.
    pub(crate) fn run_study(&self, mut study: Study, mut terms: StudyTerms, lease: StudyLease) -> Result<()> {
        let (sender, commands) = mpsc::channel(32);
        let cancel = CancellationToken::new();
        let room = study.room.clone();
        self.studies.lock().insert(room.clone(), (study.round.clone(), sender, cancel.clone()));
        if let Err(error) = self.save_study(&study, &terms, None) {
            self.studies.lock().remove(&room);
            return Err(error);
        }
        let service = self.clone();
        tokio::spawn(async move {
            let progress = |study: &Study| (study.published.len(), study.answers.len());
            let before = progress(&study);
            let (caller, home, token) = (service.clone(), room.clone(), cancel.clone());
            let call = move |name: String, prompt, phase| {
                let (caller, home, token) = (caller.clone(), home.clone(), token.clone());
                async move { caller.blind_call(&home, &name, prompt, phase, token).await }
            };
            let save = |study: &Study, report: Option<&Report>| service.save_study(study, &terms, report);
            let mut result = runner::run(&mut study, commands, &cancel, call, save).await;
            if matches!(result, Ok(Ended::Waiting)) {
                let progressed = progress(&study) > before;
                result = service.park_study(&study, &mut terms, progressed).map(|()| Ended::Waiting);
            }
            if result.is_err() {
                study.phase = StudyPhase::Cancelled;
                let _ = service.save_study(&study, &terms, None);
            }
            let waiting = matches!(result, Ok(Ended::Waiting));
            if !waiting {
                service.drop_checkpoints(&room, WaitKind::Study, None);
            }
            let cancelled = {
                let mut active = service.studies.lock();
                drop(lease);
                active.remove(&room);
                cancel.is_cancelled()
            };
            // The user may have cancelled while the wait was being saved.
            if waiting && cancelled {
                let _ = service.cancel_idle_study(&room, &study.round);
            }
            service.notify(&room);
        });
        Ok(())
    }
    /// Publishes, then saves the private checkpoint, then the state that the room shows.
    fn save_study(&self, study: &Study, terms: &StudyTerms, report: Option<&Report>) -> Result<()> {
        if let Some(report) = report {
            self.board.publish_research_batch(report, &study.roster, study.participants.len())?;
        }
        let active = study.phase.is_active();
        if active {
            self.checkpoint_study(study, terms)?;
        }
        let mut view = json!(study);
        view["staffing"] = json!(study.rationale);
        view["published"] = json!(study.published.iter().map(|item| &item.phase).collect::<Vec<_>>());
        let seats = study
            .seats()
            .into_iter()
            .map(|name| {
                let resting = study.resting.iter().find(|seat| seat.who == name);
                let state = if study.failed.contains(&name) {
                    "failed"
                } else if resting.is_some() {
                    "cooldown"
                } else {
                    study.phase.as_str()
                };
                let reset = resting.and_then(|seat| seat.limit.reset_at_ms);
                json!({"who":name,"state":state,"submitted":study.answers.contains_key(&name),"resetAtMs":reset,"reason":study.reasons.get(&name)})
            })
            .collect::<Vec<_>>();
        if active {
            view["submitted"] = json!(study.answers.len());
            view["total"] = json!(seats.len());
        }
        view["seats"] = json!(seats);
        self.state.save_study_state(&study.room, view)?;
        self.notify(&study.room);
        Ok(())
    }
    async fn blind_call(
        &self,
        room: &str,
        name: &str,
        prompt: String,
        phase: StudyPhase,
        cancel: CancellationToken,
    ) -> Result<String> {
        let member =
            self.state.load_members(room)?.into_iter().find(|peer| peer.who == name).context("成员缺失")?;
        let stage = match phase {
            StudyPhase::Answer => WorkloadStage::BlindAnswer,
            StudyPhase::Review => WorkloadStage::PeerReview,
            StudyPhase::Verify => WorkloadStage::DisputeVerify,
            _ => WorkloadStage::ResearchSummary,
        };
        let mut call = request(&member, self.cwd(room)?, prompt, stage);
        call.blind = true;
        call.workspace_bound = self.state.get_project_path(room)?.is_some();
        call.reply = rt_providers::ReplyContract::Final;
        self.invoke(&member, call, cancel).await
    }
}

fn materials_for(
    service: &AppService,
    room: &str,
    question: &mut String,
    participants: &mut Vec<String>,
    materials: Vec<StudyMaterial>,
    workflow: Option<&WorkflowTemplate>,
    continuation: Option<&ContinuationSource>,
) -> Result<rt_research::prompt_budget::Materials> {
    let mut inputs = if let Some(source) = continuation {
        let (next, prior) = continuation::resolve(&service.board, room, source, question)?;
        *question = next;
        prior
    } else {
        Default::default()
    };
    if let Some(item) = workflow {
        workflows::validate(item)?;
        ensure!(materials.len() >= item.min_files, "材料不足");
        if participants.is_empty() {
            *participants = item.participants.clone();
        }
        *question = format!("{}\n{question}\n{}", item.brief, item.output);
    }
    ensure!(!question.trim().is_empty() && question.chars().count() <= 4000, "研究问题无效");
    for (index, material) in materials.into_iter().enumerate() {
        inputs.insert(format!("材料 {index} {}", material.name), material.text);
    }
    Ok(inputs)
}
