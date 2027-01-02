//! Scripted answers for research and convergence, whose calls are all blind.
use super::*;

/// Marks text that only its author and the checkpoint may hold before a stage is published.
pub(super) const SECRET: &str = "机密观点";

pub(super) fn stage(prompt: &str) -> &'static str {
    let steps = [
        ("独立回答", "answer"),
        ("匿名审查", "review"),
        ("独立核实", "verify"),
        ("综合各阶段", "summary"),
        ("Inspect the goal independently", "proposal"),
        ("Blind review", "critique"),
        ("Reconcile all", "rfc"),
        ("Execute the assigned", "work"),
        ("Check the anonymous", "check"),
        ("Write ONE cohesive", "delivery"),
    ];
    steps.iter().find(|(text, _)| prompt.contains(text)).unwrap_or_else(|| panic!("{prompt}")).1
}
pub(super) fn reply(who: &str, stage: &str) -> String {
    let item = |name: &str| json!({"name":name,"title":"标题","scope":"范围","deps":[],"contract":"约定"});
    match stage {
        "review" => "[OK]".into(),
        "answer" | "verify" | "summary" => format!("{SECRET} {who} {stage}"),
        "critique" | "check" => json!({"verdict":"OK","critique":"符合"}).to_string(),
        "rfc" => json!({
            "agreements":[],"disputesResolved":[],"sharedContract":"契约","workItems":[item("wi-1"),item("wi-2")]
        })
        .to_string(),
        "delivery" => json!({
            "executiveSummary":"摘要","unifiedMarkdown":"正文",
            "lineage":[{"heading":"结论","sourceWorkItems":["wi-1","wi-2"],"verifiedBy":[],"resolvedDisputes":[]}]
        })
        .to_string(),
        _ => format!("{who} {stage}"),
    }
}

impl Fixture {
    pub(super) fn count(&self, call: &str) -> usize {
        self.script.calls().iter().filter(|name| *name == call).count()
    }
    /// Wakes one piece of work after its short reset has passed.
    pub(super) async fn wake_one(&self) -> Result<()> {
        sleep(Duration::from_millis(60)).await;
        assert_eq!(self.app.wake_due(now() + 3 * MINUTE).await?, 1, "{:?}", self.wait());
        Ok(())
    }
    pub(super) async fn hand_to(&self, member: &str) -> Result<Value> {
        let params = json!({"room":self.room,"waitId":self.wait().id,"member":member});
        self.app.rpc("quota.replace", params).await
    }
    pub(super) fn kept(&self, kind: &str) -> bool {
        let dir = self.dir.path().join(format!("checkpoints/{kind}/{}", self.room));
        fs::read_dir(dir).is_ok_and(|entries| entries.count() > 0)
    }
}
