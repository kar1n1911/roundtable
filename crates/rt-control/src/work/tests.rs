use crate::{
    Call, ControlPlane, MockExecutor, PeerExecutor, RoomSettings, RunRequest, Stage, executor::Response,
};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

struct Strict;
impl PeerExecutor for Strict {
    fn invoke(&self, c: Call, cancel: CancellationToken) -> Response<'_> {
        assert_eq!(c.permission, rt_protocol::WorkspacePermission::Read);
        if c.stage == Stage::Review && c.object == "wi-1" && c.attempt < 4 {
            return Box::pin(async move {
                Ok(
                    serde_json::json!({"verdict":"DISPUTE","critique":format!("问题 {}",c.attempt)})
                        .to_string(),
                )
            });
        }
        MockExecutor.invoke(c, cancel)
    }
}

#[tokio::test]
async fn review_budget_follows_room_mode() -> anyhow::Result<()> {
    let dir = tempfile::tempdir()?;
    let plane = Arc::new(ControlPlane::new(dir.path().into(), Arc::new(Strict)));
    for auto_mode in [false, true] {
        let settings = RoomSettings {
            auto_mode,
            permission: if auto_mode {
                rt_protocol::WorkspacePermission::Workspace
            } else {
                rt_protocol::WorkspacePermission::Read
            },
            ..Default::default()
        };
        let start = plane.start_with(
            RunRequest {
                goal: "核实".into(),
                ..Default::default()
            },
            &settings,
        )?;
        let done = plane.wait(&start.run_id).await?;
        let attempts = &done.work_items[0].status.attempts;
        assert_eq!(attempts.len(), if auto_mode { 4 } else { 2 });
        assert_eq!(
            attempts.last().unwrap().review.as_ref().unwrap().verdict,
            if auto_mode { "OK" } else { "DISPUTE" }
        );
        assert_eq!(done.events.iter().any(|e| e.reason == "ReviewLimit"), !auto_mode);
    }
    Ok(())
}
