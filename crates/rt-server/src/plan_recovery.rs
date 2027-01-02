use crate::plans::Plan;
use anyhow::{Context, Result, ensure};
use rt_plan::runner::TaskRetryContext;
use rt_protocol::PlanTaskDecision;
use serde_json::{Value, json};

fn validate_note(note: &str) -> Result<()> {
    ensure!(
        !note.contains('\0') && note.chars().count() <= 4000,
        "备注无效或超过 4000 字"
    );
    Ok(())
}

impl Plan {
    pub(super) fn decide(&mut self, id: &str, choice: PlanTaskDecision, note: &str) -> Result<()> {
        validate_note(note)?;
        ensure!(matches!(self.status.as_str(), "blocked" | "stopped"), "没有阻塞任务");
        self.settle();
        let blocked = |task: &Value| task["state"] == "blocked";
        let all = choice == PlanTaskDecision::Retry && matches!(id, "" | "*");
        // Older clients send a retry where newer ones offer to resume. Both mean the same then.
        if choice == PlanTaskDecision::Retry && !self.tasks.iter().any(blocked) {
            return self.resume(id, note);
        }
        ensure!(
            self.tasks.iter().any(|t| blocked(t) && (all || t["id"] == id)),
            "任务不匹配"
        );
        if choice == PlanTaskDecision::Drop {
            ensure!(!matches!(id, "" | "*"), "请指定要放弃的任务");
            ensure!(
                !self
                    .spec
                    .tasks
                    .iter()
                    .any(|other| other.deps.iter().any(|dep| dep == id)),
                "不能丢弃依赖项"
            );
            let task = self
                .tasks
                .iter_mut()
                .find(|t| t["id"] == id && blocked(t))
                .context("任务不匹配")?;
            task["state"] = json!("dropped");
            task["awaitingDecision"] = json!(false);
            self.notes.remove(id);
            if let Some(next) = self.tasks.iter().find(|t| blocked(t)) {
                self.error = next["error"].as_str().unwrap_or_default().into();
            }
        } else {
            for task in self.tasks.iter().filter(|t| blocked(t)) {
                let key = task["id"].as_str().context("缺少任务编号")?;
                self.notes.insert(
                    key.into(),
                    TaskRetryContext {
                        previous_error: task["error"].as_str().unwrap_or(&self.error).into(),
                        user_note: note.trim().into(),
                    },
                );
            }
            self.tasks.retain_mut(|t| {
                if !blocked(t) {
                    return true;
                }
                if !t["attempts"].is_array() {
                    return false;
                }
                t["state"] = json!("pending");
                t["attempt"] = json!(0);
                t["awaitingDecision"] = json!(false);
                true
            });
            self.automation.repairs_used = 0;
        }
        Ok(())
    }
    /// Nothing waits for a decision, so the work goes on with the repairs it has left.
    fn resume(&mut self, id: &str, note: &str) -> Result<()> {
        let all = matches!(id, "" | "*");
        let open = |task: &&Value| {
            matches!(task["state"].as_str(), Some("interrupted" | "pending")) && (all || task["id"] == id)
        };
        let ids: Vec<_> = self.tasks.iter().filter(open).filter_map(|task| task["id"].as_str()).collect();
        let building = self.branch.as_ref().is_some_and(|branch| branch.state == "building");
        ensure!(building && (all || !ids.is_empty()), "任务不匹配");
        for id in ids.into_iter().filter(|_| !note.trim().is_empty()) {
            self.notes.entry(id.into()).or_default().user_note = note.trim().into();
        }
        Ok(())
    }
}

// Failed drafts can predate validation and have no graph or branch.
pub(super) fn revision(old: &Value, repo: &str, change: &str) -> Result<(String, String, Value)> {
    ensure!(old["repo"] == repo, "项目不符");
    let status = old["status"].as_str().context("缺少计划状态")?;
    let goal = old["goal"].as_str().context("缺少原始目标")?;
    let runner = old["runner"]
        .as_str()
        .or_else(|| old["testRunner"].as_str())
        .unwrap_or_default();
    let mut context = if status == "draft" {
        ensure!(!change.trim().is_empty(), "不能修改此计划");
        json!({"draft":old["spec"],"change":change})
    } else {
        validate_note(change)?;
        ensure!(
            matches!(status, "blocked" | "failed" | "stopped" | "cancelled"),
            "不能修改此计划"
        );
        let mut context = json!({
            "previousStatus":status,"blockedError":old["error"],
            "taskProgress":old["tasks"],"userNote":change.trim()
        });
        for row in context["taskProgress"].as_array_mut().into_iter().flatten() {
            if let Some(obj) = row.as_object_mut() {
                for key in ["worker", "reviewer", "replacement"] {
                    obj.remove(key);
                }
            }
            for attempt in row
                .get_mut("attempts")
                .and_then(Value::as_array_mut)
                .into_iter()
                .flatten()
            {
                if let Some(obj) = attempt.as_object_mut() {
                    obj.remove("work");
                }
            }
        }
        if let Some(spec) = [&old["spec"], &old["previous"]["spec"]]
            .into_iter()
            .find(|s| s["tasks"].as_array().is_some_and(|tasks| !tasks.is_empty()))
        {
            context["previousDraft"] = spec.clone();
        }
        context
    };
    context["sourceRunId"] = old["automation"]["sourceRunId"].clone();
    Ok((goal.into(), runner.into(), context))
}

/// The branch of an unfinished plan, whose worktree goes when a new draft takes its place.
pub(super) fn unfinished(old: &Value) -> Option<String> {
    let branch = &old["branch"];
    branch["name"].as_str().filter(|_| branch["state"] == "building").map(String::from)
}
