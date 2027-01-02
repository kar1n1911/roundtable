use crate::{checkpoint::Resting, engine::*};
use rt_infra::{Context, Result};
use rt_protocol::*;
use rt_providers::quota::{QuotaExhausted, quota_error};
use std::{collections::HashMap, future::Future};
use tokio::{
    sync::mpsc,
    task::JoinSet,
    time::{Duration, sleep, timeout},
};
use tokio_util::sync::CancellationToken;

/// How long running calls may take to stop before they are dropped.
const STOP_LIMIT: Duration = Duration::from_secs(5);

pub enum Control {
    Skip(String),
    Retry(String),
}
#[derive(Debug, PartialEq)]
pub enum Ended {
    Finished,
    Cancelled,
    /// All other seats are done. The rest needs quota.
    Waiting,
}
enum Stage {
    Complete,
    Stopped(Ended),
}
type Jobs = JoinSet<(String, Result<String>)>;
/// Goes on wherever `study` stands. `save` runs after every change, before anything else happens.
pub async fn run<Call, Reply, Save>(
    study: &mut Study,
    mut commands: mpsc::Receiver<Control>,
    cancel: &CancellationToken,
    call: Call,
    save: Save,
) -> Result<Ended>
where
    Call: Fn(String, String, StudyPhase) -> Reply + Clone + Send + 'static,
    Reply: Future<Output = Result<String>> + Send + 'static,
    Save: Fn(&Study, Option<&rt_infra::storage::Report>) -> Result<()>,
{
    while study.phase.is_active() {
        save(study, None)?;
        if let Stage::Stopped(end) = stage(study, &mut commands, cancel, call.clone(), &save).await? {
            if end == Ended::Cancelled {
                study.phase = StudyPhase::Cancelled;
                save(study, None)?;
            }
            return Ok(end);
        }
        let report = study.report();
        save(study, Some(&report))?;
        study.advance(report);
    }
    save(study, None)?;
    Ok(Ended::Finished)
}
fn launch<Call, Reply>(
    jobs: &mut Jobs,
    study: &Study,
    name: String,
    call: Call,
    cancel: &CancellationToken,
) -> Result<tokio::task::AbortHandle>
where
    Call: Fn(String, String, StudyPhase) -> Reply + Send + 'static,
    Reply: Future<Output = Result<String>> + Send + 'static,
{
    let prompt = study.prompt(&name)?;
    let phase = study.phase;
    let recover = study.recover;
    let cancel = cancel.clone();
    Ok(jobs.spawn(async move {
        let mut result = call(name.clone(), prompt.clone(), phase).await;
        for seconds in [2, 8] {
            if !recover
                || cancel.is_cancelled()
                || result.as_ref().map_or_else(|error| quota_error(&error.to_string()), |_| true)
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
    cancel: &CancellationToken,
    call: Call,
    save: &Save,
) -> Result<Stage>
where
    Call: Fn(String, String, StudyPhase) -> Reply + Clone + Send + 'static,
    Reply: Future<Output = Result<String>> + Send + 'static,
    Save: Fn(&Study, Option<&rt_infra::storage::Report>) -> Result<()>,
{
    let mut jobs = Jobs::new();
    let mut handles = HashMap::new();
    for name in study.missing() {
        handles.insert(name.clone(), launch(&mut jobs, study, name, call.clone(), cancel)?);
    }
    while !study.complete() {
        if jobs.is_empty() && !study.resting.is_empty() {
            return Ok(Stage::Stopped(Ended::Waiting));
        }
        tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                let _ = timeout(STOP_LIMIT, async { while jobs.join_next().await.is_some() {} }).await;
                return Ok(Stage::Stopped(Ended::Cancelled));
            }
            command = commands.recv() => match command {
                Some(Control::Retry(name)) if study.retry(&name) => {
                    let handle = launch(&mut jobs, study, name.clone(), call.clone(), cancel)?;
                    handles.insert(name, handle);
                }
                Some(Control::Skip(name)) if study.skip(&name) => {
                    if let Some(handle) = handles.get(&name) {
                        handle.abort();
                    }
                }
                None => return Ok(Stage::Stopped(Ended::Cancelled)),
                _ => continue
            },
            joined = jobs.join_next(), if !jobs.is_empty() => {
                record(study, joined.context("任务丢失")?)?;
            }
        }
        save(study, None)?;
    }
    Ok(Stage::Complete)
}

fn record(
    study: &mut Study,
    result: std::result::Result<(String, Result<String>), tokio::task::JoinError>,
) -> Result<()> {
    if result.as_ref().is_err_and(|error| error.is_cancelled()) {
        return Ok(());
    }
    let (name, reply) = result?;
    if study.answers.contains_key(&name) {
        return Ok(());
    }
    match reply {
        Ok(text) if !text.trim().is_empty() => {
            study.answers.insert(name, text);
        }
        Err(error) if error.is::<QuotaExhausted>() => {
            let limit = error.downcast_ref::<QuotaExhausted>().context("额度记录丢失")?;
            study.resting.push(Resting::new(name, limit));
        }
        _ => study.failed.push(name),
    }
    Ok(())
}
