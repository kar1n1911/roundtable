use crate::{
    Notify, Parking, PeerExecutor, RoomSettings,
    crd::*,
    lease::Lease,
    run_state::{initial, now},
};
use anyhow::{Result, ensure};
use rt_providers::SyncMutex as Mutex;
use serde::Deserialize;
use std::{fs, path::PathBuf, sync::Arc};
use tokio::sync::{broadcast, watch};
use tokio_util::sync::CancellationToken;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    pub goal: String,
    pub kind: Option<String>,
    pub title: Option<String>,
    pub cwd: Option<PathBuf>,
    pub nodes: Option<Vec<String>>,
}
pub(crate) struct Active {
    pub id: String,
    pub cancel: CancellationToken,
    pub done: watch::Receiver<Option<String>>,
}
pub struct ControlPlane {
    pub(crate) dir: PathBuf,
    pub(crate) data_dir: PathBuf,
    pub(crate) room: String,
    pub(crate) notify: Notify,
    pub auto_enabled: Option<Arc<dyn Fn() -> bool + Send + Sync>>,
    pub settings: RoomSettings,
    pub(crate) executor: Arc<dyn PeerExecutor>,
    pub(crate) active: Mutex<Option<Active>>,
    /// Where runs wait for quota.
    pub parking: Option<Arc<dyn Parking>>,
    pub(crate) edits: Mutex<()>,
    pub(crate) headers: Mutex<crate::history::Headers>,
    pub(crate) events: broadcast::Sender<String>,
    pub defaults: Option<Vec<String>>,
    pub cwd: Option<PathBuf>,
    pub verbose: bool,
}

impl ControlPlane {
    pub fn new(dir: PathBuf, executor: Arc<dyn PeerExecutor>) -> Self {
        Self {
            dir: dir.join("control-runs/main"),
            data_dir: dir,
            room: "main".into(),
            notify: Arc::new(|_| {}),
            auto_enabled: None,
            settings: Default::default(),
            executor,
            active: Mutex::new(None),
            parking: None,
            edits: Default::default(),
            headers: Default::default(),
            events: broadcast::channel(512).0,
            defaults: None,
            cwd: None,
            verbose: false,
        }
    }
    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.events.subscribe()
    }
    /// Nothing of this process runs in the room.
    pub(crate) fn idle(&self) -> bool {
        self.active
            .lock()
            .as_ref()
            .is_none_or(|a| a.done.borrow().is_some())
    }
    /// The run that holds the room, in this or another process.
    pub fn active_id(&self) -> Option<String> {
        let local = self
            .active
            .lock()
            .as_ref()
            .filter(|a| a.done.borrow().is_none())
            .map(|a| a.id.clone());
        local.or_else(|| Lease::owner(&self.dir))
    }
    pub fn start(self: &Arc<Self>, req: RunRequest) -> Result<RunSnapshot> {
        self.start_with(req, &self.settings)
    }
    pub fn start_with(
        self: &Arc<Self>,
        req: RunRequest,
        settings: &RoomSettings,
    ) -> Result<RunSnapshot> {
        ensure!(!req.goal.trim().is_empty(), "目标不能为空");
        let has_project = settings.project.is_some() || self.cwd.is_some() || req.cwd.is_some();
        let cwd = req
            .cwd
            .or(self.cwd.clone())
            .or(settings.project.clone())
            .unwrap_or_else(|| ".".into())
            .canonicalize()?;
        ensure!(cwd.is_dir(), "工作目录无效");
        let nodes = self.resolve_nodes(settings, req.nodes)?;
        // Never carry a project's write permission to a caller-supplied directory.
        let permission = match settings.project.as_ref() {
            Some(project) if project.canonicalize()? != cwd => {
                rt_protocol::WorkspacePermission::Read
            }
            _ => settings.permission,
        };
        ensure!(!nodes.is_empty(), "没有已启用的供应商");
        let title = req.title.unwrap_or_else(|| {
            let cut = req.goal.chars().count() > 48;
            let start: String = req.goal.chars().take(48).collect();
            if cut { start + "…" } else { start }
        });
        let kind = req
            .kind
            .unwrap_or_else(|| if has_project { "goal" } else { "idea" }.into());
        ensure!(
            matches!(kind.as_str(), "idea" | "goal" | "project_analysis"),
            "无效目标类型"
        );
        ensure!(
            kind != "project_analysis" || settings.project.is_some(),
            "请先打开项目"
        );
        let spec = CharterSpec {
            kind,
            title,
            goal: req.goal,
            cwd: cwd.to_string_lossy().into(),
        };
        let id = uuid::Uuid::new_v4().to_string();
        let permission = if spec.kind == "project_analysis" {
            rt_protocol::WorkspacePermission::Read
        } else {
            permission
        };
        self.launch(initial(id, spec, nodes), settings, permission, None)
    }
    pub async fn wait(&self, id: &str) -> Result<RunSnapshot> {
        let receiver = self
            .active
            .lock()
            .as_ref()
            .filter(|a| a.id == id)
            .map(|a| a.done.clone());
        if let Some(mut done) = receiver {
            let error = done.wait_for(Option::is_some).await?.clone().unwrap();
            ensure!(error.is_empty(), "{error}");
        }
        self.snapshot(Some(id))
    }
    pub async fn cancel(&self) -> Result<RunSnapshot> {
        let run = match self.stop_local().await? {
            Some(run) => run,
            None => {
                let waiting = match self.active_id() {
                    Some(_) => None,
                    None => self.runs()?.into_iter().find(|row| row.waiting.is_some()),
                };
                let id = match waiting {
                    Some(row) => row.run_id,
                    None => Lease::request_cancel(&self.dir).await?,
                };
                (self.notify)(&self.room);
                self.snapshot(Some(&id))?
            }
        };
        // The run may have begun to wait just before it was told to stop.
        if run.waiting.is_some() {
            return self.abandon(&run.run_id);
        }
        Ok(run)
    }

    pub(crate) async fn stop_local(&self) -> Result<Option<RunSnapshot>> {
        let local = self
            .active
            .lock()
            .as_ref()
            .filter(|a| a.done.borrow().is_none())
            .map(|a| (a.id.clone(), a.cancel.clone()));
        if let Some((id, cancel)) = local {
            cancel.cancel();
            return self.wait(&id).await.map(Some);
        }
        Ok(None)
    }
    pub(crate) fn record(
        &self,
        s: &mut RunSnapshot,
        reason: &str,
        kind: &str,
        object: &str,
        message: &str,
    ) -> Result<()> {
        let warn = matches!(
            reason,
            "NodeFailover"
                | "InvalidResponse"
                | "Failed"
                | "RevisionNeeded"
                | "ReviewLimit"
                | "SinglePeer"
                | "NodeCoolingDown"
                | "SeatAbsent"
                | "QuotaWaiting"
        );
        let event = ControlEvent {
            seq: s.events.len() as u64 + 1,
            at: now(),
            level: if warn { "Warning" } else { "Normal" }.into(),
            reason: reason.into(),
            kind: kind.into(),
            object: object.into(),
            message: message.into(),
        };
        if self.verbose {
            eprintln!("{} {} {} {}", event.seq, reason, object, message)
        }
        s.events.push(event);
        let edits = self.edits.lock();
        let file = self.edit_lock()?;
        // Explanations may arrive from another process while a job is running.
        let path = self.dir.join(format!("{}.json", s.run_id));
        if path.is_file() {
            #[derive(Deserialize)]
            struct Answers {
                #[serde(default)]
                explanations: Vec<StageExplanation>,
            }
            let previous: Answers = serde_json::from_slice(&fs::read(path)?)?;
            if previous.explanations.len() > s.explanations.len() {
                s.charter.meta.resource_version +=
                    (previous.explanations.len() - s.explanations.len()) as u64;
                s.explanations = previous.explanations;
            }
        }
        self.persist(s)?;
        drop(file);
        drop(edits);
        self.publish(s);
        Ok(())
    }
}
