use crate::{
    Notify, PeerExecutor, RoomSettings,
    controllers::Engine,
    crd::*,
    lease::Lease,
    run_state::{initial, now},
};
use anyhow::{Result, ensure};
use serde::Deserialize;
use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::sync::{broadcast, watch};
use tokio_util::sync::CancellationToken;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    pub goal: String,
    pub title: Option<String>,
    pub cwd: Option<PathBuf>,
    pub nodes: Option<Vec<String>>,
}
struct Active {
    id: String,
    cancel: CancellationToken,
    done: watch::Receiver<Option<String>>,
}
pub struct ControlPlane {
    pub(crate) dir: PathBuf,
    pub(crate) data_dir: PathBuf,
    pub(crate) room: String,
    pub(crate) notify: Notify,
    pub settings: RoomSettings,
    pub(crate) executor: Arc<dyn PeerExecutor>,
    active: Mutex<Option<Active>>,
    events: broadcast::Sender<String>,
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
            settings: Default::default(),
            executor,
            active: Mutex::new(None),
            events: broadcast::channel(512).0,
            defaults: None,
            cwd: None,
            verbose: false,
        }
    }
    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.events.subscribe()
    }
    pub(crate) fn active_id(&self) -> Option<String> {
        self.active
            .lock()
            .unwrap()
            .as_ref()
            .filter(|a| a.done.borrow().is_none())
            .map(|a| a.id.clone())
            .or_else(|| Lease::owner(&self.dir))
    }
    pub fn start(self: &Arc<Self>, req: RunRequest) -> Result<RunSnapshot> {
        self.start_with(req, &self.settings)
    }
    pub fn start_with(
        self: &Arc<Self>,
        req: RunRequest,
        settings: &RoomSettings,
    ) -> Result<RunSnapshot> {
        let mut active = self.active.lock().unwrap();
        ensure!(
            active.as_ref().is_none_or(|a| a.done.borrow().is_some()),
            "已有运行中的任务"
        );
        ensure!(!req.goal.trim().is_empty(), "目标不能为空");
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
        let spec = CharterSpec {
            title,
            goal: req.goal,
            cwd: cwd.to_string_lossy().into(),
        };
        let id = uuid::Uuid::new_v4().to_string();
        let lease = Lease::acquire(&self.dir, &id)?;
        let mut run = initial(id.clone(), spec, nodes);
        self.record(&mut run, "Started", "Charter", "goal", "开始独立提案")?;
        let cancel = CancellationToken::new();
        let (tx, done) = watch::channel(None);
        *active = Some(Active {
            id,
            cancel: cancel.clone(),
            done,
        });
        let mut engine = Engine {
            permission,
            ports: settings
                .members
                .iter()
                .map(|m| (m.who.clone(), m.port))
                .collect(),
            run: run.clone(),
            plane: self.clone(),
            cancel,
        };
        tokio::spawn(async move {
            let result = tokio::select! {
                result = engine.drive() => result,
                _ = lease.cancelled() => {
                    engine.cancel.cancel();
                    Err(anyhow::anyhow!("用户取消"))
                }
            };
            let failure = result.err().map(|e| e.to_string());
            let error = engine
                .finish(failure)
                .err()
                .map(|e| e.to_string())
                .unwrap_or_default();
            drop(lease);
            tx.send_replace(Some(error));
        });
        Ok(run)
    }
    pub async fn wait(&self, id: &str) -> Result<RunSnapshot> {
        let receiver = self
            .active
            .lock()
            .unwrap()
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
        if let Some(run) = self.stop_local().await? {
            return Ok(run);
        }
        let id = Lease::request_cancel(&self.dir).await?;
        (self.notify)(&self.room);
        self.snapshot(Some(&id))
    }

    pub(crate) async fn stop_local(&self) -> Result<Option<RunSnapshot>> {
        let local = self
            .active
            .lock()
            .unwrap()
            .as_ref()
            .filter(|a| a.done.borrow().is_none())
            .map(|a| {
                a.cancel.cancel();
                a.id.clone()
            });
        if let Some(id) = local {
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
        fs::create_dir_all(&self.dir)?;
        let mut tmp = tempfile::NamedTempFile::new_in(&self.dir)?;
        serde_json::to_writer(&mut tmp, s)?;
        tmp.persist(self.dir.join(format!("{}.json", s.run_id)))?;
        (self.notify)(&self.room);
        let _ = self.events.send(s.run_id.clone());
        Ok(())
    }
}
