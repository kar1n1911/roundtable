use crate::{AppService, quota::Shelf, rpc::field};
use anyhow::{Context, Result, bail, ensure};
use rt_control::{ControlPlane, RoomSettings, RunRequest};
use serde_json::{Value, json};
use std::sync::Arc;

impl AppService {
    pub(crate) fn control_plane(&self, room: &str) -> Result<Arc<ControlPlane>> {
        ensure!(rt_infra::storage::valid_name(room), "无效房间");
        let mut rooms = self.controls.lock();
        if let Some(plane) = rooms.get(room) {
            return Ok(plane.clone());
        }
        let app = Arc::downgrade(&self.0);
        let mut plane = ControlPlane::new(self.data_dir.clone(), self.executor.clone()).for_room(
            room,
            Arc::new(move |room| {
                if let Some(inner) = app.upgrade() {
                    AppService(inner).notify(room)
                }
            }),
        )?;
        let owner = Arc::downgrade(&self.0);
        let id = room.to_string();
        plane.parking = Some(Arc::new(Shelf { app: Arc::downgrade(&self.0), room: room.into() }));
        plane.auto_enabled = Some(Arc::new(move || {
            owner
                .upgrade()
                .is_some_and(|app| app.state.automation(&id).is_ok_and(|p| p.0))
        }));
        Ok(rooms.entry(room.into()).or_insert(Arc::new(plane)).clone())
    }

    pub(crate) fn control_settings(&self, room: &str) -> Result<RoomSettings> {
        let mut members = self.state.load_members(room)?;
        members.retain(|m| self.providers.get(&m.runtime).is_some());
        Ok(RoomSettings {
            auto_mode: self.state.automation(room)?.0,
            members,
            permission: self.state.get_room_permission(room)?,
            project: self.state.get_project_path(room)?.map(Into::into),
        })
    }

    /// Replacements for a run whose own models are all gone. A single one takes two roles.
    async fn connected_nodes(&self) -> Result<Vec<String>> {
        let mut statuses = rt_providers::diagnostics::statuses_cached(&self.data_dir, false).await?;
        statuses.retain(|s| {
            s.enabled
                && s.state == "connected"
                && (s.is_custom || matches!(s.id.as_str(), "claude" | "codex" | "agy"))
        });
        ensure!(!statuses.is_empty(), "没有已连接的模型");
        if let [only] = statuses.as_slice() {
            return Ok(["architect", "skeptic"]
                .map(|role| format!("{}:{role}", only.id))
                .into());
        }
        Ok(statuses.into_iter().map(|s| s.id).collect())
    }

    pub(crate) async fn control_rpc(
        &self,
        room: &str,
        method: &str,
        ui: bool,
        params: &Value,
    ) -> Result<Value> {
        if method == "control.materialize_project" {
            return self.materialize(params).await;
        }
        let plane = self.control_plane(room)?;
        let run_id = params["runId"].as_str().filter(|s| !s.is_empty());
        match method {
            "control.project_brief" | "control.analyze_project" => {
                let project = self.state.get_project_path(room)?;
                let brief = plane.project_brief(project.as_deref().map(std::path::Path::new))?;
                if method == "control.project_brief" {
                    return Ok(json!(brief));
                }
                ensure!(brief.has_project, "请先打开有效的项目目录");
                let request = RunRequest {
                    goal: brief.goal(params["focus"].as_str()),
                    title: Some(format!(
                        "项目基线分析 · {}",
                        brief.project_name.as_deref().unwrap_or_default()
                    )),
                    kind: Some("project_analysis".into()),
                    nodes: serde_json::from_value(params["nodes"].clone())?,
                    cwd: None,
                };
                Ok(json!(plane.start_with(request, &self.control_settings(room)?)?))
            }
            "control.explain" | "control.revise_stage" => {
                let settings = self.control_settings(room)?;
                let kind = field(params, "targetKind")?;
                let id = field(params, "targetId")?;
                if method == "control.explain" {
                    Ok(json!(
                        plane
                            .explain(&settings, run_id, kind, id, field(params, "question")?)
                            .await?
                    ))
                } else {
                    // Discovery may await several probes. Keep the same parent throughout.
                    let parent = match run_id {
                        Some(id) => id.to_owned(),
                        None => plane.snapshot(None)?.run_id,
                    };
                    ensure!(!parent.is_empty(), "请选择已结束的运行");
                    let run_id = Some(parent.as_str());
                    let mut nodes: Option<Vec<String>> = serde_json::from_value(params["nodes"].clone())?;
                    if nodes.is_none() && plane.revision_nodes(&settings, run_id, None)?.is_empty() {
                        nodes = Some(self.connected_nodes().await?);
                    }
                    let instruction = params["instruction"].as_str().unwrap_or_default();
                    Ok(json!(plane.revise(
                        &settings,
                        run_id,
                        kind,
                        id,
                        instruction,
                        nodes
                    )?))
                }
            }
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
                    kind: serde_json::from_value(params["kind"].clone())?,
                    goal: field(params, "goal")?.into(),
                    title: serde_json::from_value(params["title"].clone())?,
                    nodes: serde_json::from_value(params["nodes"].clone())?,
                    cwd: None,
                };
                let mut settings = self.control_settings(room)?;
                if !ui {
                    self.refuse_replacing(room, rt_protocol::WaitKind::Converge)?;
                    settings.auto_mode = false;
                    settings.permission = rt_protocol::WorkspacePermission::Read;
                }
                Ok(json!(plane.start_with(req, &settings)?))
            }
            "control.cancel" => match plane.cancel().await {
                // A run ended by a process without a wait store leaves its record behind.
                Err(_) if self.remove_waits(room, rt_protocol::WaitKind::Converge)? => Ok(json!(plane.snapshot(None)?)),
                other => Ok(json!(other?)),
            },
            _ => bail!("未知收敛操作"),
        }
    }
    async fn materialize(&self, params: &Value) -> Result<Value> {
        use rt_infra::{git::GitRepo, workspace};
        use std::{fs::File, io::Write, path::Path};
        let source = self.control_plane(params["sourceRoom"].as_str().unwrap_or("main"))?;
        let id = match params["runId"].as_str().filter(|s| !s.is_empty()) {
            Some(id) => id.to_string(),
            None => {
                source
                    .runs()?
                    .into_iter()
                    .find(|r| r.phase == "Completed")
                    .context("没有已完成的蓝图")?
                    .run_id
            }
        };
        let run = source.snapshot(Some(&id))?;
        let text = &run.delivery.status.unified_markdown;
        ensure!(
            !run.running && run.charter.status.phase == "Completed" && !text.trim().is_empty(),
            "蓝图尚未完成"
        );
        let path = Path::new(field(params, "path")?);
        let canonical = workspace::open_directory(path, rt_protocol::DirectoryOpenMode::InitGitRepo).await?;
        File::create_new(Path::new(&canonical).join("BLUEPRINT.md"))?.write_all(text.as_bytes())?;
        let git = GitRepo::new(&canonical);
        git.command(&["add", "--", "BLUEPRINT.md"]).await?;
        git.command(&[
            "-c",
            "user.name=Roundtable",
            "-c",
            "user.email=roundtable@localhost",
            "commit",
            "-m",
            "Founding blueprint",
            "--",
            "BLUEPRINT.md",
        ])
        .await?;
        let target = workspace::project_room_id(&canonical);
        let _guard = self.room_lock(&target).lock_owned().await;
        let room = self.state.register_project(&canonical)?;
        *self.current.write() = room.clone();
        self.control_plane(&room)?.import_blueprint(run, &canonical)?;
        Ok(json!({"room":room,"project":self.project(&room)?,"runId":id}))
    }
}
