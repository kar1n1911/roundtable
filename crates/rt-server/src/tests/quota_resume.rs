//! Work that ran out of quota, with scripted members and an injected clock.
mod blind;
mod balance;
mod converge;
mod context;
mod draft;
mod guard;
mod heal;
mod plan;
mod refuse;
mod study;
mod wireshift;
use super::*;
use crate::plans::Plan;
use rt_infra::git::GitRepo;
use rt_providers::quota::QuotaExhausted;
use std::{
    collections::{HashMap, VecDeque},
    fs,
    path::{Path, PathBuf},
};

const MINUTE: i64 = 60_000;
/// Passes in real time during a test. The waker gets a later clock.
const SOON: Option<i64> = Some(40);
const HOUR: Option<i64> = Some(60 * MINUTE);

type Limits = HashMap<(&'static str, &'static str), VecDeque<Option<Option<i64>>>>;
/// Runs inside a call and may answer it. `None` leaves that to the script.
type Hook = Arc<dyn Fn(&str, &str, &Request) -> Option<Result<String>> + Send + Sync>;
#[derive(Default)]
struct Script {
    hook: parking_lot::Mutex<Option<Hook>>,
    tasks: Value,
    resize: parking_lot::Mutex<Option<String>>,
    /// What the next calls of a member run into, by member and stage. `None` lets one pass.
    limits: parking_lot::Mutex<Limits>,
    /// Files that a worker writes before its quota runs out.
    partial: parking_lot::Mutex<Vec<(&'static str, &'static str)>>,
    verdicts: parking_lot::Mutex<VecDeque<&'static str>>,
    log: parking_lot::Mutex<Vec<(String, String)>>,
    /// Calls that run until they are cancelled.
    held: parking_lot::Mutex<Vec<(&'static str, &'static str)>>,
    entered: tokio::sync::Notify,
    /// What blind calls were allowed to do.
    permissions: parking_lot::Mutex<Vec<WorkspacePermission>>,
}
impl Script {
    fn on(&self, hook: impl Fn(&str, &str, &Request) -> Option<Result<String>> + Send + Sync + 'static) {
        *self.hook.lock() = Some(Arc::new(hook));
    }
    fn limit(&self, who: &'static str, stage: &'static str, reset: Option<i64>) {
        self.limits.lock().entry((who, stage)).or_default().push_back(Some(reset));
    }
    fn pass(&self, who: &'static str, stage: &'static str) {
        self.limits.lock().entry((who, stage)).or_default().push_back(None);
    }
    fn calls(&self) -> Vec<String> {
        self.log.lock().iter().map(|(call, _)| call.clone()).collect()
    }
    fn prompt(&self, call: &str) -> String {
        self.log.lock().iter().rev().find(|(name, _)| name == call).unwrap().1.clone()
    }
}

struct Scripted(&'static str, Arc<Script>);
impl ProviderAdapter for Scripted {
    fn metadata(&self) -> ProviderMetadata {
        Simulated(self.0, None).metadata()
    }
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async { Ok(true) })
    }
    fn list_models(&self, _: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn build_invocation(&self, _: &Request) -> Result<Invocation> {
        unreachable!()
    }
    fn invoke(&self, r: Request, cancel: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            assert!(matches!(r.session, SessionMode::Ephemeral));
            let script = &self.1;
            let stage = match r.prompt.as_str() {
                text if r.blind => blind::stage(text),
                text if text.starts_with("只返回 JSON") => "draft",
                text if text.starts_with("独立审阅") => "audit",
                text if text.starts_with("实现以下任务") => "work",
                _ => "review",
            };
            let expected = match stage {
                _ if r.blind => ReplyContract::Final,
                "audit" | "review" => ReplyContract::Verdict,
                _ => ReplyContract::Plain,
            };
            assert_eq!(r.reply, expected);
            script.log.lock().push((format!("{} {stage}", self.0), r.prompt.clone()));
            let hook = script.hook.lock().clone();
            if let Some(answer) = hook.and_then(|hook| hook(self.0, stage, &r)) {
                return answer;
            }
            let limit = script.limits.lock().get_mut(&(self.0, stage)).and_then(VecDeque::pop_front);
            if let Some(Some(reset)) = limit {
                if stage == "work" {
                    for (path, text) in script.partial.lock().drain(..) {
                        fs::write(r.cwd.join(path), text)?;
                    }
                }
                let reset_at_ms = reset.map(|after| now() + after);
                let limit = QuotaLimit { reset_at_ms, ..Default::default() };
                return Err(QuotaExhausted::new(limit, "private diagnostic").into());
            }
            if r.blind {
                script.permissions.lock().push(r.permission);
                if script.held.lock().contains(&(self.0, stage)) {
                    script.entered.notify_one();
                    cancel.cancelled().await;
                    script.log.lock().push((format!("{} stopped", self.0), String::new()));
                    anyhow::bail!("已取消");
                }
                return Ok(blind::reply(self.0, stage));
            }
            if stage == "draft" && r.prompt.contains("只重拆一次") && let Some(raw) = script.resize.lock().take() {
                return Ok(raw);
            }
            Ok(match stage {
                "draft" => json!({"goal":"文件","tasks":script.tasks}).to_string(),
                "work" => {
                    let task: Value = r.prompt.split_once('{').map(|(_, rest)| {
                        serde_json::Deserializer::from_str(&format!("{{{rest}")).into_iter().next().unwrap().unwrap()
                    }).unwrap();
                    let path = r.cwd.join(task["files"][0].as_str().unwrap());
                    let old = fs::read_to_string(&path).unwrap_or_default();
                    fs::create_dir_all(path.parent().unwrap())?;
                    fs::write(path, format!("{old}{}", self.0))?;
                    "交付".into()
                }
                _ => script.verdicts.lock().pop_front().unwrap_or("[OK]").into(),
            })
        })
    }
}
fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn task(id: &str, file: &str) -> Value {
    json!({"id":id,"title":id,"acceptance":"完成","files":[file]})
}

struct Fixture {
    dir: tempfile::TempDir,
    app: AppService,
    script: Arc<Script>,
    room: String,
    repo: String,
}
impl Fixture {
    async fn new(ids: &[&'static str], tasks: Value) -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let script = Arc::new(Script { tasks, ..Default::default() });
        let repo =
            rt_infra::workspace::open_directory(&dir.path().join("repo"), DirectoryOpenMode::InitGitRepo).await?;
        let app = open(dir.path(), ids, &script)?;
        let room = app.state.register_project(&repo)?;
        app.command(StudioCommand::Member(MemberCommand::AutoFormTeam { room: room.clone() })).await?;
        Ok(Self { dir, app, script, room, repo })
    }
    async fn pair() -> Result<Self> {
        Self::new(&["codex", "claude"], json!([task("one", "a.rs")])).await
    }
    /// A new process over the same data.
    fn restart(&mut self, ids: &[&'static str]) -> Result<()> {
        self.app = open(self.dir.path(), ids, &self.script)?;
        Ok(())
    }
    async fn plan_command(&self, mut payload: Value) -> Result<Value> {
        payload["room"] = json!(self.room);
        payload["repo"] = json!(self.repo);
        self.app.rpc("studio.command", json!({"domain":"plan","payload":payload})).await
    }
    async fn generate(&self, auto: bool) -> Result<Value> {
        if auto {
            self.app.state.set_automation(&self.room, Some(true), None)?;
        }
        let draft = json!({"action":"generate_draft","goal":"文件","auto":auto,"test_runner":"node"});
        self.plan_command(draft).await
    }
    async fn approve(&self, auto: bool) -> Result<Plan> {
        let plan = self.app.load_plan(&self.room)?;
        let (version, hash) = (plan.version, plan.spec_hash);
        self.plan_command(json!({"action":"approve","version":version,"spec_hash":hash,"auto":auto})).await?;
        self.settled().await
    }
    async fn start(&self) -> Result<Plan> {
        self.generate(false).await?;
        self.approve(false).await
    }
    async fn settled(&self) -> Result<Plan> {
        timeout(Duration::from_secs(40), async {
            // A resumed draft takes the lock of the room before it registers itself.
            drop(self.app.room_lock(&self.room).lock_owned().await);
            while self.app.plans.lock().contains_key(&self.room) {
                sleep(Duration::from_millis(5)).await;
            }
        })
        .await?;
        self.app.load_plan(&self.room)
    }
    fn wait(&self) -> QuotaWait {
        let mut waits = self.app.state.quota_waits(Some(&self.room)).unwrap();
        assert_eq!(waits.len(), 1, "{waits:?}");
        waits.remove(0)
    }
    fn no_wait(&self) -> bool {
        self.app.state.quota_waits(None).unwrap().is_empty()
    }
    fn automation(&self) -> Value {
        self.app.snapshot(&self.room, 0).unwrap().metadata["automation"].clone()
    }
    async fn quota(&self, method: &str) -> Result<Value> {
        self.app.rpc(method, json!({"room":self.room,"waitId":self.wait().id})).await
    }
    async fn replace(&self, runtime: &str) -> Result<Value> {
        let members = self.app.state.load_members(&self.room)?;
        let member = &members.iter().find(|m| m.runtime == runtime).unwrap().who;
        let params = json!({"room":self.room,"waitId":self.wait().id,"member":member});
        self.app.rpc("quota.replace", params).await
    }
    /// Lets short resets pass for the accounts, then runs the waker at a later time.
    async fn wake(&self) -> Result<Plan> {
        sleep(Duration::from_millis(60)).await;
        assert_eq!(self.app.wake_due(now() + 3 * MINUTE).await?, 1, "{:?}", self.wait());
        self.settled().await
    }
    async fn file(&self, plan: &Plan, path: &str) -> Result<String> {
        let commit = &plan.branch.as_ref().unwrap().commit;
        GitRepo::new(&self.repo).command(&["show", &format!("{commit}:{path}")]).await
    }
    fn tree(&self, plan: &Plan) -> PathBuf {
        let name = plan.branch.as_ref().unwrap().name.replace('/', "-");
        self.dir.path().join("worktrees").join(name)
    }
    /// What was set aside, by number.
    fn aside(&self, plan: &Plan, number: usize) -> PathBuf {
        let name = plan.branch.as_ref().unwrap().name.replace("roundtable/", "aside-");
        self.dir.path().join(format!("worktrees/{name}-{number}"))
    }
    fn checkpoint(&self, path: &str) -> PathBuf {
        let version = self.app.load_plan(&self.room).unwrap().version;
        self.dir.path().join(format!("checkpoints/plan/{}/{version}/{path}", self.room))
    }
    async fn commit(&self, path: &str) -> Result<()> {
        fs::write(Path::new(&self.repo).join(path), "new")?;
        let git = GitRepo::new(&self.repo);
        git.command(&["add", path]).await?;
        let user = ["-c", "user.name=Test", "-c", "user.email=t@localhost"];
        git.command(&[&user[..], &["commit", "-m", "user"]].concat()).await?;
        Ok(())
    }
}
fn open(dir: &Path, ids: &[&'static str], script: &Arc<Script>) -> Result<AppService> {
    let mut registry = ProviderRegistry::default();
    for id in ids {
        registry.register(Arc::new(Scripted(id, script.clone())));
    }
    AppService::with_registry(dir, registry)
}
