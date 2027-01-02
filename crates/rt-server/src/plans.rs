use crate::drafting::DraftReservation;
use crate::{AppService, automation::Automation};

use anyhow::{Context, Result, ensure};
use rt_infra::git::GitRepo;
use rt_plan::{delivery, gates};
use rt_protocol::{PlanCommand::*, *};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;
use tokio::sync::MutexGuard;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    pub room: String,
    pub version: u32,
    pub status: String,
    pub goal: String,
    pub spec: PlanGraphSpec,
    pub spec_hash: String,
    pub repo: String,
    pub runner: String,
    pub base: String,
    pub target: String,
    pub branch: Option<Branch>,
    pub tasks: Vec<Value>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub notes: std::collections::BTreeMap<String, rt_plan::runner::TaskRetryContext>,
    pub error: String,
    #[serde(default)]
    pub automation: Automation,
    pub forecast: String,
}
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Branch {
    pub name: String,
    pub commit: String,
    pub state: String,
    pub target: String,
}
impl AppService {
    pub(crate) fn load_plan(&self, room: &str) -> Result<Plan> {
        self.state.load_plan_state(room)?.context("没有计划")
    }
    pub(crate) fn save_plan(&self, plan: &Plan) -> Result<()> {
        self.state
            .save_owned_plan(&plan.room, plan.automation.lease_revision, plan)?;
        self.notify(&plan.room);
        Ok(())
    }
    pub(crate) async fn plan(
        &self,
        room: &str,
        action: PlanCommand,
        guard: MutexGuard<'_, ()>,
        source: Option<&str>,
    ) -> Result<()> {
        ensure!(!self.studies.lock().contains_key(room), "正在研究");
        ensure!(!self.plans.lock().contains_key(room), "计划正在运行");
        let project = self.state.get_project_path(room)?.context("请先关联项目")?;
        let lease = self.state.plan_lease(room)?;
        let auto = match &action {
            GenerateDraft { auto, .. }
            | ReviseDraft { auto, .. }
            | Approve { auto, .. }
            | DecideBlockedTask { auto, .. } => *auto && self.state.automation(room)?.0,
            _ => false,
        };
        let mut cleanup = None;
        let (repo, goal, mut runner, revision) = match action {
            GenerateDraft {
                repo,
                goal,
                test_runner,
                ..
            } => {
                ensure!(repo == project, "项目不符");
                (repo, goal, test_runner, None)
            }
            ReviseDraft { repo, change, .. } => {
                ensure!(repo == project, "项目不符");
                let old = self.state.load_plan_state::<Value>(room)?.context("没有计划")?;
                let (goal, runner, context) = crate::plan_recovery::revision(&old, &repo, &change)?;
                cleanup = crate::plan_recovery::worktree(&old);
                (repo, goal, runner, Some(context))
            }
            Approve {
                repo,
                version,
                spec_hash,
                ..
            } => {
                ensure!(repo == project, "项目不符");
                let mut plan = self.approved_draft(room, &repo, version, &spec_hash)?;
                plan.automation.authorized = auto;
                plan.automation.approval = json!({"by":"user","specHash":spec_hash,"base":plan.base});
                return self.start_plan(plan, guard, lease).await;
            }
            DecideBlockedTask {
                task_id,
                choice,
                note,
                ..
            } => {
                let mut plan = self.load_plan(room)?;
                ensure!(plan.repo == project, "项目不符");
                plan.automation.authorized = auto;
                plan.automation.lease_revision = lease.revision;
                plan.decide(&task_id, choice, &note)?;
                if plan.tasks.iter().any(|t| t["state"] == "blocked") {
                    return self.save_plan(&plan);
                }
                return self.start_plan(plan, guard, lease).await;
            }
            FastForwardMerge { version, .. } => {
                return self.merge(room, version, lease.revision).await;
            }
            Stop { .. } => unreachable!(),
        };
        if runner.is_empty() {
            runner = detect_runner(Path::new(&repo)).into();
        }
        gates::command(&runner)?;
        ensure!(
            !goal.trim().is_empty() && goal.chars().count() <= 4000,
            "想法无效"
        );
        if let Some(old) = self.state.load_plan_state::<Value>(room)? {
            ensure!(
                !matches!(old["status"].as_str(), Some("running" | "planning")),
                "请先恢复中断的计划"
            );
        }
        let id = revision
            .as_ref()
            .and_then(|v| v["sourceRunId"].as_str())
            .or(source)
            .filter(|id| !id.is_empty());
        let parent = if auto || id.is_some() {
            Some(self.control_plane(room)?.snapshot(id)?.run_id)
        } else {
            None
        };
        let mut reservation = DraftReservation::begin(self, room, &goal, &repo, &runner, auto)?;
        drop(guard);
        let draft = tokio::select! {
            biased;
            _ = reservation.cancel.cancelled() => Err(anyhow::anyhow!("起草已停止")),
            result = self.draft(room, &repo, goal, runner, revision, (&reservation,auto)) => result,
        };
        let _guard = self.room_lock(room).lock_owned().await;
        let version = reservation.version;
        reservation.finish(draft.map(|mut plan| {
            plan.automation.source_run_id = parent.clone();
            plan.automation.lease_revision = lease.revision;
            plan
        }))?;
        drop(_guard);
        if let Some(path) = cleanup {
            let _ = GitRepo::new(repo).remove_worktree(&path).await;
        }
        if auto {
            let lock = self.room_lock(room);
            let guard = lock.lock().await;
            let mut plan = self.load_plan(room)?;
            let review = &plan.automation.draft_review;
            if self.state.automation(room)? == (true, true)
                && plan.version == version
                && plan.status == "draft"
                && !self.studies.lock().contains_key(room)
                && matches!(review["verdict"].as_str(), Some("OK" | "OK_WITH_NOTES"))
                && review["specHash"] == plan.spec_hash
                && crate::draft_review::still_independent(review, &self.enabled_members(room)?)
                && !crate::draft_review::sensitive(&plan.spec)
                && self.clear_for_code(room, parent.as_deref())?
            {
                plan.automation.approval = json!({"by":"auto","specHash":plan.spec_hash,"base":plan.base,"reviewer":review["reviewer"]});
                reservation.transfer();
                self.start_plan(plan, guard, lease).await?;
            }
        }
        Ok(())
    }
    fn clear_for_code(&self, room: &str, id: Option<&str>) -> Result<bool> {
        let run = self.control_plane(room)?.snapshot(id)?;
        Ok(run.run_id.is_empty()
            || (!run.running
                && run.charter.status.phase == "Completed"
                && run.work_items.iter().all(|w| {
                    w.status.phase == "Integrated"
                        && w.status
                            .attempts
                            .last()
                            .and_then(|a| a.review.as_ref())
                            .is_some_and(|r| r.verdict == "OK")
                })))
    }
    pub(crate) fn stop_plan(&self, room: &str) -> Result<()> {
        let Some(token) = self.plans.lock().get(room).cloned() else {
            let _lease = self.state.plan_lease(room)?;
            return self.state.stop_active_plan(room);
        };
        token.cancel();
        Ok(())
    }
    fn approved_draft(&self, room: &str, repo: &str, version: u32, spec_hash: &str) -> Result<Plan> {
        let plan = self.load_plan(room)?;
        ensure!(
            plan.repo == repo
                && (plan.status == "draft"
                    || (matches!(plan.status.as_str(), "stopped" | "blocked")
                        && plan.branch.as_ref().is_some_and(|b| b.state == "building")
                        && !plan.tasks.iter().any(|t| t["state"] == "blocked")))
                && plan.version == version
                && plan.spec_hash == spec_hash,
            "草案已变化"
        );
        Ok(plan)
    }
    async fn merge(&self, room: &str, version: u32, revision: u64) -> Result<()> {
        let mut plan = self.load_plan(room)?;
        ensure!(plan.version == version && plan.status == "done", "不可合入");
        let branch = plan.branch.as_mut().context("没有交付")?;
        ensure!(branch.state == "open", "已合入");
        delivery::merge(
            &GitRepo::new(&plan.repo),
            &plan.target,
            &plan.base,
            &branch.name,
            &branch.commit,
        )
        .await?;
        plan.automation.lease_revision = revision;
        branch.state = "merged".into();
        self.save_plan(&plan)
    }
    pub(crate) async fn diff(&self, room: &str) -> Result<Value> {
        let plan = self.load_plan(room)?;
        let branch = plan.branch.context("没有交付")?;
        delivery::inspect(&GitRepo::new(plan.repo), &branch.name, &plan.base, &branch.commit).await
    }
}
fn detect_runner(path: &Path) -> &'static str {
    [
        ("Cargo.toml", "cargo"),
        ("go.mod", "go"),
        ("package.json", "npm"),
        ("pyproject.toml", "python"),
    ]
    .into_iter()
    .find(|(file, _)| path.join(file).is_file())
    .map_or("node", |(_, runner)| runner)
}
