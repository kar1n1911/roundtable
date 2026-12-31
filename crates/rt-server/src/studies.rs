use crate::{AppService, service::request};
use anyhow::{Context, Result, ensure};
use rt_protocol::{effort::WorkloadStage, *};
use rt_research::{
    continuation,
    engine::Study,
    runner::{self, Control},
    workflows,
};
use rt_team::staffing::*;
use serde_json::json;
use tokio::sync::mpsc;
impl AppService {
    pub(crate) async fn research(&self, room: &str, action: ResearchCommand) -> Result<()> {
        let (round, control) = match action {
            ResearchCommand::Start { .. } => return self.start_study(room, action),
            ResearchCommand::Cancel { round, .. } => (round, Control::Cancel),
            ResearchCommand::SkipSeat { round, member, .. } => (round, Control::Skip(member)),
            ResearchCommand::RetrySeat { round, member, .. } => (round, Control::Retry(member)),
        };
        let handle = self.studies.lock().get(room).cloned();
        let Some((active, sender)) = handle else {
            ensure!(matches!(control, Control::Cancel), "没有在研任务");
            return self.state.cancel_active_study(room, &round);
        };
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
            participants: selection.participants,
            editor: selection.editor,
            budget,
            recover,
            source: continuation,
            rationale: selection.rationale,
            failed: vec![],
            incomplete: false,
            materials: inputs,
            published: vec![],
        })
    }
    fn start_study(&self, room: &str, action: ResearchCommand) -> Result<()> {
        ensure!(!self.studies.lock().contains_key(room) && !self.plans.lock().contains_key(room), "房间忙");
        let mut study = self.prepare(action)?;
        study.prompt(&study.editor)?;
        let (sender, commands) = mpsc::channel(32);
        self.studies.lock().insert(room.into(), (study.round.clone(), sender));
        if let Err(error) = self.save_study(&study, None) {
            self.studies.lock().remove(room);
            return Err(error);
        }
        let service = self.clone();
        let room = room.to_owned();
        tokio::spawn(async move {
            let caller = service.clone();
            let result = runner::run(
                &mut study,
                commands,
                move |name, prompt, phase| {
                    let caller = caller.clone();
                    let room = room.to_string();
                    async move { caller.blind_call(&room, &name, prompt, phase).await }
                },
                |study, report| service.save_study(study, report),
            )
            .await;
            if result.is_err() {
                study.phase = StudyPhase::Cancelled;
                let _ = service.save_study(&study, None);
            }
            service.studies.lock().remove(&study.room);
            service.notify(&study.room);
        });
        Ok(())
    }
    fn save_study(&self, study: &Study, report: Option<&rt_infra::storage::Report>) -> Result<()> {
        if let Some(report) = report {
            self.board.publish_research_batch(report, &study.participants)?;
        }
        let mut view = json!(study);
        view["staffing"] = json!(study.rationale);
        view["published"] = json!(study.published.iter().map(|item| &item.phase).collect::<Vec<_>>());
        let seats = study
            .seats()
            .into_iter()
            .map(|name| {
                let state = if study.failed.contains(&name) { "failed" } else { study.phase.as_str() };
                json!({"who":name,"state":state})
            })
            .collect::<Vec<_>>();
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
        self.invoke(&member, call, Default::default()).await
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
