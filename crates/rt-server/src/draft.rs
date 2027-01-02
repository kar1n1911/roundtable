//! One drafting job: what to draft, how far it got, and how it ends.
use crate::{
    AppService,
    automation::{Automation, Calls},
    draft_review::Draft,
    drafting::DraftReservation,
    plans::Plan,
    quota::pause::{DRAFT_REVIEW, PLANNING, Pause},
};
use anyhow::{Context, Result};
use rt_infra::{git::GitRepo, storage::PlanLease};
use rt_plan::{checkpoint::Seat, scheduler, schema};
use rt_protocol::WaitKind;
use rt_providers::quota::QuotaExhausted;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;

/// Everything needed to go on after a wait. It holds the prompt, so it is only saved privately.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct DraftJob {
    pub room: String,
    pub repo: String,
    pub goal: String,
    pub runner: String,
    pub auto: bool,
    pub source_run_id: Option<String>,
    pub revision: Option<Value>,
    /// Zero until the room is reserved.
    pub version: u32,
    pub base: String,
    pub target: String,
    pub progress: DraftProgress,
    pub automation: Automation,
    /// The plan that the room showed while this draft waited.
    pub expects: Value,
    pub seats: Vec<Seat>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct DraftProgress {
    pub author: Option<Seat>,
    /// Authors that the user replaced. Their text is part of the prompt, so they cannot review.
    pub former: Vec<Seat>,
    /// Chosen by the user.
    pub reviewer: Option<Seat>,
    /// Includes earlier drafts, validation errors and objections.
    pub prompt: String,
    /// A valid answer that only lacks its review.
    pub unreviewed: Option<String>,
    pub corrections: u32,
    pub resized: bool,
    pub fallback: Option<String>,
    pub objections: u32,
}
/// A pause without a plan waits for the author, one with a plan for the reviewer.
struct Drafted {
    plan: Option<Plan>,
    pause: Option<Pause>,
}

impl AppService {
    async fn draft(&self, job: &mut DraftJob, reservation: &DraftReservation<'_>) -> Result<Drafted> {
        let git = GitRepo::new(&job.repo);
        if job.base.is_empty() {
            job.base = git.snapshot_head().await?;
            job.target = git.command(&["branch", "--show-current"]).await?;
        }
        job.version = reservation.version;
        job.automation.authorized = job.auto;
        job.automation.source_run_id.clone_from(&job.source_run_id);
        let members = self.enabled_members(&job.room)?;
        let started = std::time::Instant::now();
        let draft = Draft {
            calls: Calls::new(self, &reservation.cancel)?,
            members: &members,
            path: Path::new(&job.repo),
            goal: &job.goal,
            room: &job.room,
        };
        let result = draft
            .generate(&mut job.automation, &mut job.progress, job.revision.as_ref())
            .await;
        job.automation.elapsed_ms += started.elapsed().as_millis() as u64;
        job.automation.calls_used += draft.calls.used();
        job.automation.drafting.append(&mut draft.calls.spent.lock());
        job.automation.progressed |= draft.calls.answered();
        let resting = draft.calls.resting.lock().take();
        let pause = |error: QuotaExhausted, job: &DraftJob, kept: bool| -> Result<Pause> {
            let (seat, review) = resting.clone().context("缺少等待的成员")?;
            let mut seats = vec![seat];
            seats.extend(job.progress.author.clone().filter(|author| *author != seats[0]));
            Ok(Pause {
                task_id: None,
                seats,
                stage: if review { DRAFT_REVIEW } else { PLANNING }.into(),
                error,
                kept: if kept { vec!["draft".into()] } else { vec![] },
            })
        };
        let (spec, limit) = match result {
            Ok(result) => result,
            Err(error) => {
                let limit = error.downcast::<QuotaExhausted>()?;
                let begun = job.progress.corrections + job.progress.objections > 0;
                return Ok(Drafted {
                    plan: None,
                    pause: Some(pause(limit, job, begun)?),
                });
            }
        };
        let pause = limit.map(|limit| pause(limit, job, true)).transpose()?;
        let spec_hash = schema::spec_hash(&spec, &job.base, &job.runner)?;
        let configs = rt_providers::config::load(&self.data_dir)?;
        let members = self.configured_members(&job.room)?;
        let (forecast, planned) = scheduler::forecast_with_history(
            &spec,
            &members,
            &self.quota.read(),
            &configs,
            &job.automation.drafting,
        )
        .map(|cost| (format!("预计 {} 分钟", cost.minutes.ceil()), cost.planned))
        .unwrap_or_else(|error| (error.to_string(), vec![]));
        if job.automation.draft_review.is_object() {
            job.automation.draft_review["specHash"] = json!(spec_hash);
        }
        let plan = Plan {
            automation: job.automation.clone(),
            room: job.room.clone(),
            version: job.version,
            status: "draft".into(),
            goal: job.goal.clone(),
            spec,
            spec_hash,
            repo: job.repo.clone(),
            runner: job.runner.clone(),
            base: job.base.clone(),
            target: job.target.clone(),
            branch: None,
            tasks: vec![],
            notes: Default::default(),
            error: String::new(),
            forecast,
            planned,
        };
        Ok(Drafted {
            plan: Some(plan),
            pause,
        })
    }

    /// Drafts without holding the room, then publishes the draft or puts the job aside.
    pub(crate) async fn run_draft(
        &self,
        mut job: DraftJob,
        lease: PlanLease,
        // After the lease, so that it is dropped while the lease still holds.
        mut reservation: DraftReservation<'_>,
        cleanup: Option<String>,
    ) -> Result<()> {
        let room = job.room.clone();
        let draft = tokio::select! {
            biased;
            _ = reservation.cancel.cancelled() => Err(anyhow::anyhow!("起草已停止")),
            result = self.draft(&mut job, &reservation) => result,
        };
        let guard = self.room_lock(&room).lock_owned().await;
        let draft = match draft {
            Ok(Drafted {
                plan,
                pause: Some(pause),
            }) => {
                let revision = lease.revision;
                let plan = plan.map(|mut plan| {
                    plan.automation.lease_revision = revision;
                    plan
                });
                let drafted = plan.is_some();
                reservation.pause(&mut job, plan, &pause)?;
                if drafted {
                    self.replaced(&job, true, cleanup).await;
                }
                return Ok(());
            }
            Ok(Drafted { plan, .. }) => plan.context("没有草案"),
            Err(error) => Err(error),
        };
        reservation.finish(draft.map(|mut plan| {
            plan.automation.lease_revision = lease.revision;
            plan
        }))?;
        drop(guard);
        self.replaced(&job, false, cleanup).await;
        if job.auto {
            self.approve_automatically(&job, lease, reservation).await?;
        }
        Ok(())
    }
    /// A finished draft takes the place of the older plan and everything kept for it.
    async fn replaced(&self, job: &DraftJob, waiting: bool, cleanup: Option<String>) {
        self.drop_checkpoints(&job.room, WaitKind::Plan, None);
        let version = job.version.to_string();
        self.drop_checkpoints(&job.room, WaitKind::Draft, waiting.then_some(version.as_str()));
        if let Some(branch) = cleanup {
            let _ = crate::worktree_heal::retire(&job.repo, &self.data_dir, &branch).await;
        }
    }

    async fn approve_automatically(
        &self,
        job: &DraftJob,
        lease: PlanLease,
        reservation: DraftReservation<'_>,
    ) -> Result<()> {
        let room = &job.room;
        let lock = self.room_lock(room);
        let guard = lock.lock().await;
        let mut plan = self.load_plan(room)?;
        let review = &plan.automation.draft_review;
        if self.state.automation(room)? == (true, true)
            && plan.version == job.version
            && plan.status == "draft"
            && !self.studies.lock().contains_key(room)
            && matches!(review["verdict"].as_str(), Some("OK" | "OK_WITH_NOTES"))
            && review["specHash"] == plan.spec_hash
            && crate::draft_review::still_independent(review, &self.enabled_members(room)?)
            && !crate::draft_review::sensitive(&plan.spec)
            && self.clear_for_code(room, job.source_run_id.as_deref())?
        {
            plan.automation.approval =
                json!({"by":"auto","specHash":plan.spec_hash,"base":plan.base,"reviewer":review["reviewer"]});
            plan.automation.waits = 0;
            plan.automation.full_context = true;
            reservation.transfer();
            self.start_plan(plan, guard, lease).await?;
        }
        Ok(())
    }
}
