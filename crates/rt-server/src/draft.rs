use crate::{
    AppService,
    automation::{Automation, Calls},
    draft_review::Draft,
    drafting::DraftReservation,
    plans::Plan,
};
use anyhow::Result;
use rt_infra::git::GitRepo;
use rt_plan::{scheduler, schema};
use serde_json::{Value, json};
use std::path::Path;
impl AppService {
    pub(crate) async fn draft(
        &self,
        room: &str,
        repo: &str,
        goal: String,
        runner: String,
        revision: Option<Value>,
        (reservation, auto): (&DraftReservation<'_>, bool),
    ) -> Result<Plan> {
        let path = Path::new(repo);
        let git = GitRepo::new(repo);
        let base = git.snapshot_head().await?;
        let target = git.command(&["branch", "--show-current"]).await?;
        let members = self.enabled_members(room)?;
        let now = std::time::Instant::now();
        let mut automation = Automation {
            authorized: auto,
            ..Default::default()
        };
        let draft = Draft {
            calls: Calls::new(self, &reservation.cancel)?,
            members: &members,
            path,
            goal: &goal,
            room,
        };
        let spec = draft.generate(&mut automation, revision).await?;
        automation.elapsed_ms = now.elapsed().as_millis() as u64;
        automation.calls_used = draft.calls.used();
        let version = reservation.version;
        let spec_hash = schema::spec_hash(&spec, &base, &runner)?;
        let configs = rt_providers::config::load(&self.data_dir)?;
        let forecast = scheduler::forecast_with_config(&spec, &members, &self.quota.read(), &configs)
            .map(|cost| format!("预计 {} 分钟", cost.minutes))
            .unwrap_or_else(|error| error.to_string());
        if automation.draft_review.is_object() {
            automation.draft_review["specHash"] = json!(spec_hash);
        }
        Ok(Plan {
            automation,
            room: room.into(),
            version,
            status: "draft".into(),
            goal,
            spec,
            spec_hash,
            repo: repo.into(),
            runner,
            base,
            target,
            branch: None,
            tasks: vec![],
            notes: Default::default(),
            error: String::new(),
            forecast,
        })
    }
}
