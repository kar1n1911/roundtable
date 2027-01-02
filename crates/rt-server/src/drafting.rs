//! A room reservation owns its persisted planning snapshot until the draft is committed.
use crate::{AppService, draft::DraftJob, plans::Plan, quota::pause::Pause};
use anyhow::{Context, Result, ensure};
use rt_protocol::{QuotaWait, WaitKind};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

pub(super) struct DraftReservation<'a> {
    service: &'a AppService,
    room: String,
    previous: Option<Value>,
    pending: Value,
    pub cancel: CancellationToken,
    pub version: u32,
    finished: bool,
    transferred: bool,
}

impl<'a> DraftReservation<'a> {
    pub fn begin(service: &'a AppService, job: &DraftJob) -> Result<Self> {
        let room = job.room.as_str();
        let previous = service.state.load_plan_state::<Value>(room)?;
        let last = previous
            .as_ref()
            .and_then(|plan| plan["version"].as_u64())
            .unwrap_or(0);
        // A job that waited keeps its version.
        let version = match job.version {
            0 => u32::try_from(last)?.checked_add(1).context("计划版本过大")?,
            version => version,
        };
        let mut pending = json!({
            "room": room, "status": "planning", "version": version, "goal": job.goal,
            "repo": job.repo, "testRunner": job.runner, "runner": job.runner,
            "automation":{"authorized":job.auto,"phase":"planning","callsUsed":job.automation.calls_used},
            "requestId": uuid::Uuid::new_v4()
        });
        if let Some(old) = previous.as_ref().filter(|plan| {
            matches!(plan["status"].as_str(), Some("draft" | "blocked" | "stopped"))
                && plan["spec"].is_object()
        }) {
            pending["previous"] = old.clone();
            pending["spec"] = old["spec"].clone();
        }
        let cancel = CancellationToken::new();
        service.plans.lock().insert(room.into(), cancel.clone());
        if let Err(error) = service.state.save_plan_state(room, &pending) {
            service.plans.lock().remove(room);
            return Err(error);
        }
        service.notify(room);
        Ok(Self {
            service,
            room: room.into(),
            previous,
            pending,
            cancel,
            version,
            finished: false,
            transferred: false,
        })
    }

    fn owns_snapshot(&self) -> Result<bool> {
        let current = self.service.state.load_plan_state::<Value>(&self.room)?;
        Ok(current.is_some_and(|plan| {
            plan["status"] == "planning" && plan["requestId"] == self.pending["requestId"]
        }))
    }

    pub fn finish(&mut self, result: Result<Plan>) -> Result<()> {
        ensure!(self.owns_snapshot()?, "起草已停止或被替换");
        if self.cancel.is_cancelled() {
            anyhow::bail!("起草已停止");
        }
        match result {
            Ok(plan) => self.commit(&json!(plan), None, &[WaitKind::Draft, WaitKind::Plan])?,
            Err(error) => {
                self.interrupt("failed", &error.to_string())?;
                return Err(error);
            }
        }
        self.finished = true;
        Ok(())
    }

    /// Puts the job aside. A valid draft is shown meanwhile, otherwise the older plan comes back.
    pub fn pause(&mut self, job: &mut DraftJob, plan: Option<Plan>, pause: &Pause) -> Result<()> {
        ensure!(self.owns_snapshot()?, "起草已停止或被替换");
        ensure!(!self.cancel.is_cancelled(), "起草已停止");
        let drafted = plan.is_some();
        let shown = match (plan, &self.previous) {
            (Some(plan), _) => json!(plan),
            (None, Some(old)) if old["spec"].is_object() => old.clone(),
            _ => {
                let mut record = self.pending.clone();
                record["status"] = json!("stopped");
                record["error"] = json!("额度不足，等待恢复");
                record["automation"] = json!(job.automation);
                record
            }
        };
        let wait = match self.service.pause_draft(job, pause, &shown) {
            Ok(wait) => wait,
            // Without a checkpoint a valid draft is still worth showing.
            Err(_) if drafted => return self.commit(&shown, None, &[WaitKind::Draft, WaitKind::Plan]),
            Err(error) => {
                self.interrupt("failed", &error.to_string())?;
                return Err(error);
            }
        };
        self.commit(&shown, Some(&wait), &[WaitKind::Plan])?;
        // A stop that arrived while this was written found no wait to remove.
        if self.cancel.is_cancelled() {
            self.service.drop_plan_waits(&self.room)?;
        }
        Ok(())
    }
    fn commit(&mut self, plan: &Value, wait: Option<&QuotaWait>, ended: &[WaitKind]) -> Result<()> {
        let revision = plan["automation"]["leaseRevision"].as_u64().filter(|_| plan["status"] == "draft");
        let revision = revision.filter(|_| plan["version"].as_u64() == Some(self.version.into()));
        self.service.state.commit_plan(&self.room, revision, plan, wait, ended)?;
        self.finished = true;
        self.service.notify(&self.room);
        Ok(())
    }

    // Execution inherits the same cancellation token without an unowned interval.
    pub fn transfer(mut self) {
        self.transferred = true;
    }

    fn interrupt(&mut self, status: &str, error: &str) -> Result<()> {
        let mut record = match self.previous.as_ref() {
            Some(old) if old["status"] == "draft" => old.clone(),
            Some(old)
                if matches!(old["status"].as_str(), Some("blocked" | "stopped")) && old["spec"].is_object() =>
            {
                // A failed rewrite must not destroy the option to resume the old branch.
                self.service.state.save_plan_state(&self.room, old)?;
                self.finished = true;
                self.service.notify(&self.room);
                return Ok(());
            }
            _ => {
                if let Some(current) = self.service.state.load_plan_state::<Value>(&self.room)? {
                    self.pending["automation"] = current["automation"].clone();
                }
                self.pending["status"] = json!(status);
                self.pending.clone()
            }
        };
        record["error"] = json!(error);
        self.service.state.save_plan_state(&self.room, record)?;
        self.finished = true;
        self.service.notify(&self.room);
        Ok(())
    }
}

impl Drop for DraftReservation<'_> {
    fn drop(&mut self) {
        // The MCP caller can drop the entire future without sending PlanCommand::Stop.
        if !self.finished && self.owns_snapshot().unwrap_or(false) {
            let _ = self.interrupt("cancelled", "起草已停止");
        }
        if !self.transferred {
            self.service.plans.lock().remove(&self.room);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_and_dropped_drafts_are_terminal() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let app = AppService::open(dir.path())?;
        let job = DraftJob {
            room: "main".into(),
            goal: "想法".into(),
            repo: "repo".into(),
            runner: "node".into(),
            ..Default::default()
        };
        let begin = || DraftReservation::begin(&app, &job);
        let mut draft = begin()?;
        assert!(draft.finish(Err(anyhow::anyhow!("模型不可用"))).is_err());
        drop(draft);
        let plan = &app.snapshot("main", 0)?.metadata["plan"];
        assert_eq!(plan["status"], "failed");
        assert_eq!(plan["error"], "模型不可用");
        drop(begin()?);
        assert_eq!(app.snapshot("main", 0)?.metadata["plan"]["status"], "cancelled");
        assert!(!app.plans.lock().contains_key("main"));
        Ok(())
    }
}
