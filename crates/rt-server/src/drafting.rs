//! A room reservation owns its persisted planning snapshot until the draft is committed.
use crate::{AppService, plans::Plan};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

pub(super) struct DraftReservation<'a> {
    service: &'a AppService,
    room: &'a str,
    previous: Option<Value>,
    pending: Value,
    pub cancel: CancellationToken,
    pub version: u32,
    finished: bool,
    transferred: bool,
}

impl<'a> DraftReservation<'a> {
    pub fn begin(
        service: &'a AppService,
        room: &'a str,
        goal: &str,
        repo: &str,
        runner: &str,
        authorized: bool,
    ) -> Result<Self> {
        let previous = service.state.load_plan_state::<Value>(room)?;
        let last = previous
            .as_ref()
            .and_then(|plan| plan["version"].as_u64())
            .unwrap_or(0);
        let version = u32::try_from(last)?.checked_add(1).context("计划版本过大")?;
        let mut pending = json!({
            "room": room, "status": "planning", "version": version, "goal": goal,
            "repo": repo, "testRunner": runner, "runner": runner,
            "automation":{"authorized":authorized,"phase":"planning"},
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
            room,
            previous,
            pending,
            cancel,
            version,
            finished: false,
            transferred: false,
        })
    }

    fn owns_snapshot(&self) -> Result<bool> {
        let current = self.service.state.load_plan_state::<Value>(self.room)?;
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
            Ok(plan) => self.service.save_plan(&plan)?,
            Err(error) => {
                self.interrupt("failed", &error.to_string())?;
                return Err(error);
            }
        }
        self.finished = true;
        Ok(())
    }

    // Execution inherits the same cancellation token without an unowned interval.
    pub fn transfer(mut self) {
        self.transferred = true;
    }

    fn interrupt(&mut self, status: &str, error: &str) -> Result<()> {
        let mut record = match self.previous.as_ref() {
            Some(old) if old["status"] == "draft" => old.clone(),
            Some(old) if matches!(old["status"].as_str(), Some("blocked" | "stopped")) => {
                // A failed rewrite must not destroy the option to resume the old branch.
                self.service.state.save_plan_state(self.room, old)?;
                self.finished = true;
                self.service.notify(self.room);
                return Ok(());
            }
            _ => {
                if let Some(current) = self.service.state.load_plan_state::<Value>(self.room)? {
                    self.pending["automation"] = current["automation"].clone();
                }
                self.pending["status"] = json!(status);
                self.pending.clone()
            }
        };
        record["error"] = json!(error);
        self.service.state.save_plan_state(self.room, record)?;
        self.finished = true;
        self.service.notify(self.room);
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
            self.service.plans.lock().remove(self.room);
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
        let begin = || DraftReservation::begin(&app, "main", "想法", "repo", "node", false);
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
