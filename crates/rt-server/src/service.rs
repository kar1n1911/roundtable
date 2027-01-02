use anyhow::{Context, Result, ensure};
use parking_lot::{Mutex, RwLock};
use rt_infra::{RoomsRepo, StateRepo, storage::valid_name};
use rt_protocol::*;
use rt_providers::{ProviderRegistry, Request};
use serde_json::{Value, json};
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::sync::{broadcast, mpsc};
use tokio_util::sync::CancellationToken;
#[derive(Clone, Debug, serde::Serialize)]
#[serde(tag = "type")]
pub enum ServerEvent {
    #[serde(rename = "room.updated")]
    RoomUpdated { room: String },
}
#[derive(Clone)]
pub struct AppService(pub(crate) Arc<Inner>);
type Controls = HashMap<String, (String, mpsc::Sender<rt_research::runner::Control>)>;
pub struct Inner {
    pub(crate) controls: Mutex<HashMap<String, Arc<rt_control::ControlPlane>>>,
    pub(crate) executor: Arc<dyn rt_control::PeerExecutor>,
    pub(crate) data_dir: PathBuf,
    pub(crate) state: StateRepo,
    pub(crate) board: RoomsRepo,
    pub(crate) providers: ProviderRegistry,
    pub(crate) studies: Mutex<Controls>,
    pub(crate) plans: Mutex<HashMap<String, CancellationToken>>,
    pub(crate) quota: RwLock<rt_team::staffing::Quotas>,
    mutations: Mutex<HashMap<String, std::sync::Weak<tokio::sync::Mutex<()>>>>,
    pub(crate) installs: tokio::sync::Mutex<()>,
    pub(crate) current: RwLock<String>,
    events: broadcast::Sender<ServerEvent>,
    scratch: PathBuf,
}
impl std::ops::Deref for AppService {
    type Target = Inner;
    fn deref(&self) -> &Inner {
        &self.0
    }
}
impl AppService {
    pub fn open(dir: &Path) -> Result<Self> {
        Self::with_registry(dir, ProviderRegistry::at(dir.into()))
    }
    pub fn with_registry(dir: &Path, providers: ProviderRegistry) -> Result<Self> {
        let executor = Arc::new(rt_control::ProviderExecutor(providers.clone()));
        Self::with_executor(dir, providers, executor)
    }

    pub fn with_executor(
        dir: &Path,
        providers: ProviderRegistry,
        executor: Arc<dyn rt_control::PeerExecutor>,
    ) -> Result<Self> {
        let state = StateRepo::open(dir)?;
        let board = RoomsRepo::open(dir)?;
        let scratch = dir.join("scratch");
        std::fs::create_dir_all(&scratch)?;
        Ok(Self(Arc::new(Inner {
            state,
            board,
            controls: Default::default(),
            executor,
            data_dir: dir.into(),
            providers,
            studies: Default::default(),
            plans: Default::default(),
            current: RwLock::new("main".into()),
            events: broadcast::channel(256).0,
            mutations: Default::default(),
            installs: Default::default(),
            scratch,
            quota: Default::default(),
        })))
    }
    pub fn subscribe(&self) -> broadcast::Receiver<ServerEvent> {
        self.events.subscribe()
    }
    pub fn notify(&self, room: &str) {
        let _ = self.events.send(ServerEvent::RoomUpdated { room: room.into() });
    }
    pub fn current(&self) -> String {
        self.current.read().clone()
    }
    pub fn set_quotas(&self, readings: rt_team::staffing::Quotas) {
        *self.quota.write() = readings;
    }
    pub fn rooms(&self) -> Result<Value> {
        let mut ids: BTreeSet<_> = self.state.rooms()?.into_iter().chain(self.board.rooms()?).collect();
        ids.insert(self.current());
        ids.insert("main".into());
        let mut rooms = vec![];
        for room in ids {
            rooms.push(json!({"room":room,"project":self.project(&room)?}));
        }
        Ok(json!({"current":self.current(),"rooms":rooms}))
    }
    pub(crate) fn project(&self, room: &str) -> Result<Option<ProjectRef>> {
        Ok(self.state.get_project_path(room)?.map(|path| ProjectRef {
            name: Path::new(&path).file_name().unwrap_or_default().to_string_lossy().into_owned(),
            path,
        }))
    }
    pub(crate) fn cwd(&self, room: &str) -> Result<PathBuf> {
        Ok(self.state.get_project_path(room)?.map(PathBuf::from).unwrap_or_else(|| self.scratch.clone()))
    }
    // Keep saved seats intact so re-enabling a provider restores its assignments.
    pub(crate) fn enabled_members(&self, room: &str) -> Result<Vec<MemberRecord>> {
        let configs = rt_providers::config::load(&self.data_dir)?;
        let mut members = self.state.load_members(room)?;
        members.retain(|m| match configs.get(&m.runtime) {
            Some(cfg) => cfg.enabled,
            None => self.providers.get(&m.runtime).is_some(),
        });
        for member in &mut members {
            if member.model.is_empty() {
                member.model = configs.get(&member.runtime).cloned().unwrap_or_default().model(&member.runtime);
            }
        }
        Ok(members)
    }

    pub fn snapshot(&self, room: &str, after: i64) -> Result<RoomSnapshot> {
        let board = self.board.read_board(room, after)?;
        let study = self.state.load_study_state::<Value>(room)?;
        let active_study_phase = study
            .as_ref()
            .and_then(|item| serde_json::from_value::<StudyPhase>(item["phase"].clone()).ok())
            .filter(|phase| phase.is_active());
        let mut metadata = std::collections::BTreeMap::new();
        if let Some(value) = study {
            metadata.insert("study".into(), value);
        }
        let mut plan = self.state.load_plan_state::<Value>(room)?;
        if plan.as_ref().is_some_and(|p| matches!(p["status"].as_str(), Some("running" | "planning")))
            && let Ok(_lease) = self.state.plan_lease(room)
        {
            let _ = self.state.stop_active_plan(room);
            plan = self.state.load_plan_state(room)?;
        }
        metadata.insert(
            "automation".into(),
            crate::automation::snapshot(
                self.state.automation(room)?,
                plan.as_ref(),
                self.plans.lock().contains_key(room),
            ),
        );
        if let Some(plan) = plan {
            metadata.insert("plan".into(), plan);
        }
        Ok(RoomSnapshot {
            room: room.into(),
            online: true,
            permission: self.state.get_room_permission(room)?,
            project: self.project(room)?,
            peers: self.state.load_members(room)?,
            events: board.events,
            tasks: board.tasks,
            cursor: board.cursor,
            active_study_phase,
            metadata,
        })
    }
    pub(crate) fn room_lock(&self, room: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut locks = self.mutations.lock();
        if let Some(lock) = locks.get(room).and_then(std::sync::Weak::upgrade) {
            return lock;
        }
        locks.retain(|_, lock| lock.strong_count() > 0);
        let lock = Arc::new(tokio::sync::Mutex::new(()));
        locks.insert(room.to_owned(), Arc::downgrade(&lock));
        lock
    }

    pub async fn command(&self, command: StudioCommand) -> Result<RoomSnapshot> {
        self.ui_command(command, None).await
    }
    pub(crate) async fn ui_command(&self, command: StudioCommand, source: Option<&str>) -> Result<RoomSnapshot> {
        if let StudioCommand::Discussion(DiscussionCommand::Read { room, after }) = command {
            return self.snapshot(&room, after);
        }
        if let StudioCommand::Workspace(WorkspaceCommand::OpenDirectory { path, create_mode }) = command {
            let canonical = rt_infra::workspace::open_directory(Path::new(&path), create_mode).await?;
            let id = rt_infra::workspace::project_room_id(&canonical);
            let _guard = self.room_lock(&id).lock_owned().await;
            let room = self.state.register_project(&canonical)?;
            *self.current.write() = room.clone();
            self.notify(&room);
            return self.snapshot(&room, 0);
        }
        let payload = serde_json::to_value(&command)?;
        let room = payload["payload"]["room"].as_str().context("缺少房间")?;
        ensure!(valid_name(room), "无效房间");
        let found = match &command {
            StudioCommand::Workspace(WorkspaceCommand::SwitchRoom { .. }) => {
                *self.current.write() = room.into();
                self.notify(room);
                return self.snapshot(room, 0);
            }
            StudioCommand::Plan(PlanCommand::Stop { .. }) => {
                self.stop_plan(room)?;
                self.notify(room);
                return self.snapshot(room, 0);
            }
            StudioCommand::Research(action) if !matches!(action, ResearchCommand::Start { .. }) => {
                self.research(room, action.clone()).await?;
                self.notify(room);
                return self.snapshot(room, 0);
            }
            StudioCommand::Member(MemberCommand::AutoFormTeam { .. }) => self.providers.discover().await,
            _ => Vec::new(),
        };
        let lock = self.room_lock(room);
        let guard = lock.lock().await;
        match command {
            StudioCommand::Workspace(WorkspaceCommand::SetAutoMode { enabled, allow_auto_approve, .. }) => {
                self.state.set_automation(room, enabled, allow_auto_approve)?;
                if allow_auto_approve.is_some() {
                    let mut rooms: BTreeSet<_> = self.state.rooms()?.into_iter().chain(self.board.rooms()?).collect();
                    rooms.insert("main".into());
                    rooms.insert(self.current());
                    for other in rooms {
                        if other != room {
                            self.notify(&other);
                        }
                    }
                }
            }
            StudioCommand::Workspace(WorkspaceCommand::SetPermission { permission, .. }) => {
                self.state.set_room_permission(room, permission)?
            }
            StudioCommand::Workspace(_) => unreachable!(),
            StudioCommand::Member(action) => {
                ensure!(!self.studies.lock().contains_key(room) && !self.plans.lock().contains_key(room), "房间忙");
                if let MemberCommand::ClearNotes { who, .. } | MemberCommand::Remove { who, .. } = &action {
                    self.state.set_note(room, who, "")?;
                }
                let mut peers = self.state.load_members(room)?;
                rt_team::roster::apply_discovered(room, &mut peers, action, &self.providers, &found)?;
                self.state.save_members(room, &peers)?;
            }
            StudioCommand::Discussion(action) => self.discuss(room, action)?,
            StudioCommand::Research(action) => self.research(room, action).await?,
            StudioCommand::Plan(action) => self.plan(room, action, guard, source).await?,
        }
        self.notify(room);
        self.snapshot(room, 0)
    }
    pub(crate) async fn invoke(
        &self,
        member: &MemberRecord,
        request: Request,
        cancel: CancellationToken,
    ) -> Result<String> {
        self.providers.get(&member.provider).context("供应商不可用")?.invoke(request, cancel).await
    }
}
pub(crate) fn request(member: &MemberRecord, cwd: PathBuf, prompt: String, stage: effort::WorkloadStage) -> Request {
    let effort = match member.effort {
        EffortMode::Auto => Some(auto_effort_for_stage(stage)),
        EffortMode::Fixed(level) => Some(level),
        EffortMode::Default => None,
    };
    Request { cwd, prompt, effort, model: member.model.clone(), port: member.port, ..Default::default() }
}
