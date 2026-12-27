use crate::{engine::*, prompt_budget::Materials};
use rt_infra::{Context, Result};
use rt_protocol::*;
use std::{collections::HashMap, future::Future};
use tokio::{
    sync::mpsc,
    task::JoinSet,
    time::{Duration, sleep},
};
pub enum Control {
    Skip(String),
    Retry(String),
    Cancel,
}
type Jobs = JoinSet<(String, Result<String>)>;
pub async fn run<Call, Reply, Save>(
    study: &mut Study,
    mut commands: mpsc::Receiver<Control>,
    call: Call,
    save: Save,
) -> Result<()>
where
    Call: Fn(String, String, StudyPhase) -> Reply + Clone + Send + 'static,
    Reply: Future<Output = Result<String>> + Send + 'static,
    Save: Fn(&Study, Option<&rt_infra::storage::Report>) -> Result<()>,
{
    while study.phase.is_active() {
        save(study, None)?;
        let Some(answers) = stage(study, &mut commands, call.clone(), &save).await? else { break };
        let report = study.report(answers);
        save(study, Some(&report))?;
        study.phase = advance(study.phase, study.mode, &report.documents);
        study.published.push(report);
    }
    save(study, None)
}
fn launch<Call, Reply>(
    jobs: &mut Jobs,
    study: &Study,
    name: String,
    call: Call,
) -> Result<tokio::task::AbortHandle>
where
    Call: Fn(String, String, StudyPhase) -> Reply + Send + 'static,
    Reply: Future<Output = Result<String>> + Send + 'static,
{
    let prompt = study.prompt(&name)?;
    let phase = study.phase;
    let recover = study.recover;
    Ok(jobs.spawn(async move {
        let mut result = call(name.clone(), prompt.clone(), phase).await;
        for seconds in [2, 8] {
            if !recover
                || result.is_ok()
                || result.as_ref().is_err_and(|error| rt_providers::quota::quota_error(&error.to_string()))
            {
                break;
            }
            sleep(Duration::from_secs(seconds)).await;
            result = call(name.clone(), prompt.clone(), phase).await;
        }
        (name, result)
    }))
}

async fn stage<Call, Reply, Save>(
    study: &mut Study,
    commands: &mut mpsc::Receiver<Control>,
    call: Call,
    save: &Save,
) -> Result<Option<Materials>>
where
    Call: Fn(String, String, StudyPhase) -> Reply + Clone + Send + 'static,
    Reply: Future<Output = Result<String>> + Send + 'static,
    Save: Fn(&Study, Option<&rt_infra::storage::Report>) -> Result<()>,
{
    let mut jobs = Jobs::new();
    let mut answers = Materials::new();
    let mut handles = HashMap::new();
    for name in study.seats() {
        handles.insert(name.clone(), launch(&mut jobs, study, name, call.clone())?);
    }
    while answers.len() < handles.len() {
        tokio::select! {
            command = commands.recv() => match command {
                Some(Control::Retry(name)) if study.failed.contains(&name) => {
                    study.failed.retain(|failed| failed != &name);
                    let handle = launch(&mut jobs, study, name.clone(), call.clone())?;
                    handles.insert(name, handle);
                }
                Some(Control::Skip(name)) if handles.contains_key(&name) && !answers.contains_key(&name) => {
                    handles[&name].abort();
                    study.incomplete = true;
                    study.failed.retain(|failed| failed != &name);
                    answers.insert(name, SKIPPED.into());
                }
                Some(Control::Cancel) | None => {
                    study.phase = StudyPhase::Cancelled;
                    return Ok(None)
                }
                _ => continue
            },
            joined = jobs.join_next(), if !jobs.is_empty() => {
                record(study,&mut answers,joined.context("任务丢失")?)?;
            }
        }
        save(study, None)?;
    }
    Ok(Some(answers))
}

fn record(
    study: &mut Study,
    answers: &mut Materials,
    result: std::result::Result<(String, Result<String>), tokio::task::JoinError>,
) -> Result<()> {
    if result.as_ref().is_err_and(|error| error.is_cancelled()) {
        return Ok(());
    }
    let (name, reply) = result?;
    if answers.contains_key(&name) {
        return Ok(());
    }
    match reply {
        Ok(text) if !text.trim().is_empty() => {
            answers.insert(name, text);
        }
        _ => study.failed.push(name),
    }
    Ok(())
}
