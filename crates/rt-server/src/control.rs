use crate::{AppService, rpc::field};
use anyhow::{Result, bail, ensure};
use rt_control::{ControlPlane, RoomSettings, RunRequest};
use serde_json::{Value, json};
use std::sync::Arc;

impl AppService {
    fn control_plane(&self, room: &str) -> Result<Arc<ControlPlane>> {
        ensure!(rt_infra::storage::valid_name(room), "无效房间");
        let mut rooms = self.controls.lock();
        if let Some(plane) = rooms.get(room) {
            return Ok(plane.clone());
        }
        let app = Arc::downgrade(&self.0);
        let plane = ControlPlane::new(self.data_dir.clone(), self.executor.clone()).for_room(
            room,
            Arc::new(move |room| {
                if let Some(inner) = app.upgrade() {
                    AppService(inner).notify(room)
                }
            }),
        )?;
        Ok(rooms.entry(room.into()).or_insert(Arc::new(plane)).clone())
    }

    fn control_settings(&self, room: &str) -> Result<RoomSettings> {
        let mut members = self.state.load_members(room)?;
        members.retain(|m| self.providers.get(&m.runtime).is_some());
        Ok(RoomSettings {
            members,
            permission: self.state.get_room_permission(room)?,
            project: self.state.get_project_path(room)?.map(Into::into),
        })
    }

    pub(crate) async fn control_rpc(
        &self,
        room: &str,
        method: &str,
        params: &Value,
    ) -> Result<Value> {
        let plane = self.control_plane(room)?;
        match method {
            "control.runs" => Ok(json!({"runs":plane.runs()?})),
            "control.snapshot" => {
                let mut run = plane.snapshot(params["runId"].as_str())?;
                if run.run_id.is_empty() {
                    run.nodes = plane.resolve_nodes(&self.control_settings(room)?, None)?;
                }
                Ok(json!(run))
            }
            "control.start" => {
                let req = RunRequest {
                    goal: field(params, "goal")?.into(),
                    title: serde_json::from_value(params["title"].clone())?,
                    nodes: serde_json::from_value(params["nodes"].clone())?,
                    cwd: None,
                };
                Ok(json!(plane.start_with(req, &self.control_settings(room)?)?))
            }
            "control.cancel" => Ok(json!(plane.cancel().await?)),
            _ => bail!("未知收敛操作"),
        }
    }
}
