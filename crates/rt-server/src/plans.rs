use crate::drafting::DraftReservation;
use crate::{AppService, service::request};
use anyhow::{Context, Result, ensure};
use rt_infra::git::GitRepo;
use rt_plan::{delivery, gates, scheduler, schema};
use rt_protocol::{PlanCommand::*, effort::WorkloadStage, *};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;
use tokio::sync::MutexGuard;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    pub room: String,
    pub version: u32,
    pub status: String,
    pub goal: String,
    pub spec: PlanGraphSpec,
    pub spec_hash: String,
    pub repo: String,
    pub runner: String,
    pub base: String,
    pub target: String,
    pub branch: Option<Branch>,
    pub tasks: Vec<Value>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub notes: std::collections::BTreeMap<String, rt_plan::runner::TaskRetryContext>,
    pub error: String,
    pub forecast: String,
}
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Branch {
    pub name: String,
    pub commit: String,
    pub state: String,
    pub target: String,
}
impl AppService {
    pub(crate) fn load_plan(&self, room: &str) -> Result<Plan> {
        self.state.load_plan_state(room)?.context("没有计划")
    }
    pub(crate) fn save_plan(&self, plan: &Plan) -> Result<()> {
        self.state.save_plan_state(&plan.room, plan)?;
        self.notify(&plan.room);
        Ok(())
    }
    pub(crate) async fn plan(
        &self,
        room: &str,
        action: PlanCommand,
        guard: MutexGuard<'_, ()>,
    ) -> Result<()> {
        ensure!(!self.studies.lock().contains_key(room), "正在研究");
        ensure!(!self.plans.lock().contains_key(room), "计划正在运行");
        let project = self.state.get_project_path(room)?.context("请先关联项目")?;
        let mut cleanup = None;
        let (repo, goal, mut runner, revision) = match action {
            GenerateDraft {
                repo,
                goal,
                test_runner,
                ..
            } => {
                ensure!(repo == project, "项目不符");
                (repo, goal, test_runner, None)
            }
            ReviseDraft { repo, change, .. } => {
                ensure!(repo == project, "项目不符");
                let old = self
                    .state
                    .load_plan_state::<Value>(room)?
                    .context("没有计划")?;
                let (goal, runner, context) = crate::plan_recovery::revision(&old, &repo, &change)?;
                cleanup = crate::plan_recovery::worktree(&old);
                (repo, goal, runner, Some(context))
            }
            Approve {
                repo,
                version,
                spec_hash,
                ..
            } => {
                ensure!(repo == project, "项目不符");
                let plan = self.approved_draft(room, &repo, version, &spec_hash)?;
                return self.start_plan(plan, guard).await;
            }
            DecideBlockedTask {
                task_id,
                choice,
                note,
                ..
            } => return self.decide(room, &task_id, choice, &note, guard).await,
            FastForwardMerge { version, .. } => return self.merge(room, version).await,
            Stop { .. } => unreachable!(),
        };
        if runner.is_empty() {
            runner = detect_runner(Path::new(&repo)).into();
        }
        gates::command(&runner)?;
        ensure!(
            !goal.trim().is_empty() && goal.chars().count() <= 4000,
            "想法无效"
        );
        let reservation = DraftReservation::begin(self, room, &goal, &repo, &runner)?;
        drop(guard);
        let draft = tokio::select! {
            _ = reservation.cancel.cancelled() => Err(anyhow::anyhow!("起草已停止")),
            result = self.draft(room, &repo, goal, runner, revision, reservation.version) => result,
        };
        let _guard = self.room_lock(room).lock_owned().await;
        reservation.finish(draft)?;
        drop(_guard);
        if let Some(path) = cleanup {
            let _ = GitRepo::new(repo).remove_worktree(&path).await;
        }
        Ok(())
    }
    pub(crate) fn stop_plan(&self, room: &str) -> Result<()> {
        let Some(token) = self.plans.lock().get(room).cloned() else {
            return self.state.stop_active_plan(room);
        };
        token.cancel();
        Ok(())
    }
    fn approved_draft(
        &self,
        room: &str,
        repo: &str,
        version: u32,
        spec_hash: &str,
    ) -> Result<Plan> {
        let plan = self.load_plan(room)?;
        ensure!(
            plan.repo == repo
                && plan.status == "draft"
                && plan.version == version
                && plan.spec_hash == spec_hash,
            "草案已变化"
        );
        Ok(plan)
    }
    async fn draft(
        &self,
        room: &str,
        repo: &str,
        goal: String,
        runner: String,
        revision: Option<Value>,
        version: u32,
    ) -> Result<Plan> {
        let path = Path::new(repo);
        let git = GitRepo::new(repo);
        let base = git.snapshot_head().await?;
        let target = git.command(&["branch", "--show-current"]).await?;
        let members = self.enabled_members(room)?;
        let mut spec = propose(self, &members, path, &goal, revision).await?;
        schema::validate(path, &mut spec, true)?;
        let spec_hash = schema::spec_hash(&spec, &base, &runner)?;
        let configs = rt_providers::config::load(&self.data_dir)?;
        let forecast =
            scheduler::forecast_with_config(&spec, &members, &self.quota.read(), &configs)
                .map(|cost| format!("预计 {} 分钟", cost.minutes))
                .unwrap_or_else(|error| error.to_string());
        Ok(Plan {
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
    async fn merge(&self, room: &str, version: u32) -> Result<()> {
        let mut plan = self.load_plan(room)?;
        ensure!(plan.version == version && plan.status == "done", "不可合入");
        let branch = plan.branch.as_mut().context("没有交付")?;
        ensure!(branch.state == "open", "已合入");
        delivery::merge(
            &GitRepo::new(&plan.repo),
            &plan.target,
            &plan.base,
            &branch.name,
            &branch.commit,
        )
        .await?;
        branch.state = "merged".into();
        self.save_plan(&plan)
    }
    pub(crate) async fn diff(&self, room: &str) -> Result<Value> {
        let plan = self.load_plan(room)?;
        let branch = plan.branch.context("没有交付")?;
        delivery::inspect(
            &GitRepo::new(plan.repo),
            &branch.name,
            &plan.base,
            &branch.commit,
        )
        .await
    }
}
fn detect_runner(path: &Path) -> &'static str {
    [
        ("Cargo.toml", "cargo"),
        ("go.mod", "go"),
        ("package.json", "npm"),
        ("pyproject.toml", "python"),
    ]
    .into_iter()
    .find(|(file, _)| path.join(file).is_file())
    .map_or("node", |(_, runner)| runner)
}

async fn propose(
    service: &AppService,
    members: &[MemberRecord],
    path: &Path,
    goal: &str,
    revision: Option<Value>,
) -> Result<PlanGraphSpec> {
    let architect = members
        .iter()
        .filter(|member| rt_team::staffing::ready(member) && member.runtime != "orca-session")
        .max_by_key(|member| {
            (rt_providers::profile(&member.runtime).skill[&TaskKind::Design] * 100.) as i32
        })
        .context("没有架构师")?;
    let example = json!({
        "goal":"建议目标",
        "tasks":[{
            "id":"one","title":"标题","files":["文件路径"],"inputs":[],"deps":[],
            "acceptance":"每小阶段换行的可复现验收条件",
            "checks":[{"name":"说明","expect":"new","script":"可执行的 Node ESM 检查脚本"}]
        }]
    });
    let direction = match &revision {
        Some(data) if data.get("previousStatus").is_some() => {
            "根据失败原因和备注重新设计整个方案，从原仓库基线开始，不假设旧分支的任务已完成。"
        }
        Some(_) => "按修改意见修订旧稿，未提及部分保留。",
        None => "",
    };
    let context = revision.unwrap_or_default();
    let prompt = format!(
        "只返回 JSON 实施计划，不执行修改。原始想法 {goal}。{direction} 上下文 {context}。1-24 项任务，每项最多 4 个 checks。格式 {example}。new 修改前失败，keep 前后通过。"
    );
    let call = request(architect, path.into(), prompt, WorkloadStage::Planning);
    let text = service.invoke(architect, call, Default::default()).await?;
    let spec: PlanGraphSpec =
        serde_json::from_value(rt_providers::reply_parser::parse_reply(&text)?)?;
    Ok(spec)
}
