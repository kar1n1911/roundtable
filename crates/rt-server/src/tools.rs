use crate::{AppService, rpc::field};
use anyhow::{Context, Result, bail, ensure};
use rt_protocol::*;
use rt_research::runner::Control;
use serde_json::{Value, json};
use tokio::time::{Duration, Instant, sleep};
impl AppService {
    async fn tool_room(&self, args: &Value) -> Result<String> {
        let expected: Option<WorkspacePermission> =
            serde_json::from_value(args["permission"].clone()).context("无效的工作区权限")?;
        let (room, project) = self.resolve_room(args).await?;
        if let Some(permission) = expected {
            ensure!(self.state.get_room_permission(&room)? == permission, "房间权限与请求不符");
        }
        if let Some(path) = project {
            self.state.register_project(&path)?;
        }
        Ok(room)
    }

    async fn resolve_room(&self, args: &Value) -> Result<(String, Option<String>)> {
        if let Some(room) = args["room"].as_str() {
            ensure!(rt_infra::storage::valid_name(room), "无效房间");
            return Ok((room.into(), None));
        }
        if let Some(project) = args["project"].as_str() {
            if std::path::Path::new(project).is_absolute() {
                let path = rt_infra::workspace::open_directory(project.as_ref(), DirectoryOpenMode::Existing).await?;
                return Ok((rt_infra::workspace::project_room_id(&path), Some(path)));
            }
            let projects = self.rooms()?;
            let matches: Vec<_> = projects["rooms"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|item| item["project"]["name"] == project)
                .collect();
            ensure!(matches.len() == 1, "项目不存在或重名");
            return Ok((field(matches[0], "room")?.into(), None));
        }
        Ok((self.current(), None))
    }
    pub(crate) async fn tool(&self, name: &str, args: &Value) -> Result<Value> {
        ensure!(args.get("auto").is_none() && name != "set_auto_mode", "工具不可授权自动执行");
        if name == "converge" {
            let method = match field(args, "action")? {
                "start" => "control.start",
                "status" => "control.snapshot",
                "runs" => "control.runs",
                "cancel" => "control.cancel",
                _ => bail!("未知收敛操作"),
            };
            let mut params = json!({"room":args["room"],"nodes":args["nodes"],"goal":args["goal"]});
            if params["room"].is_null() {
                params["room"] = json!("main");
            }
            params["runId"] = args["run_id"].clone();
            let room = self.tool_room(&params).await?;
            return self.control_rpc(&room, method, false, &params).await;
        }
        let room = self.tool_room(args).await?;
        if name == "roundtable" {
            return self.board_tool(&room, args).await;
        }
        if name == "list_teams" {
            return Ok(json!({"teams":self.rooms()?["rooms"]}));
        }
        if name == "wait_result" {
            return self.wait_result(&room, args).await;
        }
        let snapshot = self.snapshot(&room, 0)?;
        if name == "team_status" {
            return Ok(
                json!({"room":room,"peers":snapshot.peers,"permission":snapshot.permission,"study":snapshot.metadata.get("study"),"plan":self.brief(&room)?}),
            );
        }
        if name == "delivery_status" || name == "plan_revise" {
            let plan = self.load_plan(&room)?;
            ensure!(field(args, "round")? == format!("plan-{}", plan.version), "计划版本已变化");
            if name == "delivery_status" {
                return Ok(
                    json!({"branch":plan.branch,"status":plan.status,"files":self.diff(&room).await.ok().map(|view|view["files"].clone())}),
                );
            }
        }
        if name == "research_control" {
            return self.control(&room, args).await;
        }
        if snapshot.peers.is_empty() && name == "goal" {
            self.command(StudioCommand::Member(MemberCommand::AutoFormTeam { room: room.clone() })).await?;
        }
        if name == "ask_team" {
            ensure!(snapshot.permission == WorkspacePermission::Read, "MCP 讨论仅限只读房间");
            let posted = self
                .command(StudioCommand::Discussion(DiscussionCommand::Say {
                    room: room.clone(),
                    body: field(args, "body")?.into(),
                }))
                .await?;
            return Ok(json!({"room":room,"round":format!("discussion-{}",posted.cursor)}));
        }
        self.start_tool(&room, name, args).await
    }
    async fn start_tool(&self, room: &str, name: &str, args: &Value) -> Result<Value> {
        let text = match name {
            "goal" => field(args, "goal")?,
            "research" => field(args, "body")?,
            "plan_revise" => field(args, "change")?,
            _ => bail!("不支持的工具"),
        };
        let modify = ["实现", "添加", "修改", "修复", "重构", "implement", "fix ", "refactor"]
            .iter()
            .any(|word| text.to_lowercase().contains(word));
        let planning = name == "plan_revise"
            || name == "goal"
                && (args["kind"] == "plan" || args["kind"].is_null() && modify && self.project(room)?.is_some());
        if planning {
            let repo = self.state.get_project_path(room)?.context("计划需要关联项目")?;
            let command = if name == "plan_revise" {
                PlanCommand::ReviseDraft { auto: false, room: room.into(), repo, change: text.into() }
            } else {
                ensure!(
                    args["replace"] == true || self.load_plan(room).map_or(true, |plan| plan.status != "draft"),
                    "已有待批准草案"
                );
                PlanCommand::GenerateDraft {
                    auto: false,
                    room: room.into(),
                    repo,
                    goal: text.into(),
                    test_runner: String::new(),
                }
            };
            // Only this closed pair of draft commands is available to MCP.
            let lock = self.room_lock(room);
            self.plan(room, command, lock.lock().await, None).await?;
            if let Some(wait) = self.draft_wait(room)? {
                return Ok(json!({"room":room,"round":format!("plan-{}",wait.target),"status":"waiting_quota"}));
            }
            let version = self.load_plan(room)?.version;
            return Ok(json!({"room":room,"round":format!("plan-{version}"),"status":"needs_approval"}));
        }
        self.refuse_replacing(room, WaitKind::Study)?;
        let start = json!({
            "action":"start","room":room,"question":text,
            "participants":args.get("participants").cloned().unwrap_or(json!([])),
            "budget_kib":args["budget"],"recover":args["recover"].as_bool().unwrap_or(true)
        });
        let snapshot = self.command(StudioCommand::Research(serde_json::from_value(start)?)).await?;
        Ok(json!({"room":room,"round":snapshot.metadata["study"]["round"],"status":"pending"}))
    }
    /// Tools cannot push aside work that waits for the user or for quota.
    pub(crate) fn refuse_replacing(&self, room: &str, kind: WaitKind) -> Result<()> {
        let waits = self.state.quota_waits(Some(room))?;
        ensure!(waits.iter().all(|wait| wait.kind != kind), "该房间有工作正在等待额度，请由用户继续或先取消");
        Ok(())
    }
    async fn control(&self, room: &str, args: &Value) -> Result<Value> {
        let round = field(args, "round")?;
        let member = || Ok::<_, anyhow::Error>(field(args, "member")?.to_string());
        match field(args, "operation")? {
            "retry" => self.steer_running(room, round, Control::Retry(member()?)).await?,
            "skip" => self.steer_running(room, round, Control::Skip(member()?)).await?,
            "cancel" => {
                let action = ResearchCommand::Cancel { room: room.into(), round: round.into() };
                self.command(StudioCommand::Research(action)).await?;
            }
            _ => bail!("操作无效"),
        }
        Ok(json!({"room":room,"status":"sent"}))
    }
    /// A draft that has nothing to show yet.
    fn draft_wait(&self, room: &str) -> Result<Option<QuotaWait>> {
        let waits = self.state.quota_waits(Some(room))?;
        Ok(waits.into_iter().find(|wait| {
            wait.kind == WaitKind::Draft && wait.stage == crate::quota::pause::PLANNING
        }))
    }
    fn brief(&self, room: &str) -> Result<Value> {
        let Some(mut plan) = self.state.load_plan_state::<Value>(room)? else { return Ok(Value::Null) };
        if let Some(tasks) = plan["spec"]["tasks"].as_array_mut() {
            for task in tasks {
                task.as_object_mut().context("无效任务")?.remove("checks");
            }
        }
        Ok(json!({
            "goal":plan["goal"],"spec":plan["spec"],"version":plan["version"],
            "status":plan["status"],"forecast":plan["forecast"],"branch":plan["branch"]
        }))
    }
    async fn wait_result(&self, room: &str, args: &Value) -> Result<Value> {
        let until = Instant::now() + Duration::from_secs(args["seconds"].as_u64().unwrap_or(45).min(600));
        loop {
            let result = self.result(room, args["round"].as_str())?;
            if result["status"] != "pending" || Instant::now() >= until {
                return Ok(result);
            }
            sleep(Duration::from_millis(200)).await;
        }
    }
    fn result(&self, room: &str, round: Option<&str>) -> Result<Value> {
        if let Some(seq) = round.and_then(|key| key.strip_prefix("discussion-")) {
            let events = self.board.read_board(room, seq.parse()?)?.events;
            return Ok(json!({"status":if events.is_empty(){"pending"}else{"done"},"events":events}));
        }
        let plan = self.brief(room)?;
        // Read only. Tools can see the wait but never end it.
        let waits = self.state.quota_waits(Some(room))?;
        let held = |kind, wait: &&QuotaWait| wait.kind == kind && wait.state != WaitState::NeedsUser;
        if let Some(wait) = waits.iter().find(|wait| held(WaitKind::Draft, wait))
            && round.is_some_and(|id| id == format!("plan-{}", wait.target))
            && !self.plans.lock().contains_key(room)
            && (plan["status"] != "draft" || plan["version"] != json!(wait.target.parse::<u32>().ok()))
        {
            return Ok(json!({"room":room,"status":"waiting_quota","resumeAtMs":wait.resume_at_ms}));
        }
        if round.is_some_and(|id| id.starts_with("plan-")) || round.is_none() && !plan.is_null() {
            ensure!(
                !plan.is_null() && round.is_none_or(|id| id == format!("plan-{}", plan["version"])),
                "计划已变化"
            );
            let status = match plan["status"].as_str() {
                Some("draft") if self.plans.lock().contains_key(room) => "pending",
                Some("draft") => "needs_approval",
                Some("running" | "planning") => "pending",
                Some("stopped") if waits.iter().any(|wait| held(WaitKind::Plan, &wait)) => "waiting_quota",
                _ => plan["status"].as_str().unwrap_or("unknown"),
            };
            return Ok(json!({"room":room,"plan":plan,"status":status}));
        }
        let study = self.state.load_study_state::<Value>(room)?.unwrap_or(Value::Null);
        let id = round.or_else(|| study["round"].as_str()).context("没有研究")?;
        if let Ok(report) = self.board.read_report_stage(room, id, "summary") {
            return Ok(json!({"status":"done","documents":report.documents}));
        }
        ensure!(study["round"] == id, "未找到轮次");
        let waiting = waits.iter().find(|wait| wait.kind == WaitKind::Study && wait.target == id);
        if let Some(wait) = waiting.filter(|wait| wait.state != WaitState::Resuming) {
            return Ok(json!({
                "status":"waiting_quota","resumeAtMs":wait.resume_at_ms,"reason":wait.reason,"study":study
            }));
        }
        let status = if study["phase"] == "cancelled" {
            "cancelled"
        } else if study["failed"].as_array().is_some_and(|items| !items.is_empty()) {
            "failed"
        } else {
            "pending"
        };
        Ok(json!({"status":status,"study":study}))
    }
    async fn board_tool(&self, room: &str, args: &Value) -> Result<Value> {
        let who = field(args, "who")?;
        ensure!(
            rt_infra::storage::valid_name(who)
                && who != DEFAULT_USER_NAME
                && !self.state.load_members(room)?.iter().any(|peer| peer.who == who),
            "身份无效"
        );
        let after = args["after"].as_i64().unwrap_or_default();
        let body = args["body"].as_str().unwrap_or_default();
        match field(args, "op")? {
            "read" => {}
            "wait" => {
                for _ in 0..100 {
                    if self.board.read_board(room, after)?.cursor > after {
                        break;
                    }
                    sleep(Duration::from_millis(200)).await;
                }
            }
            "say" => {
                self.board.post_message(room, who, body)?;
            }
            "task" => {
                self.board.create_task(room, who, body)?;
            }
            op => {
                let action: TaskBoardOp = serde_json::from_value(op.into())?;
                self.board.transition_task(room, who, args["id"].as_i64().context("缺少任务编号")?, action, body)?;
            }
        }
        if !matches!(args["op"].as_str(), Some("read" | "wait")) {
            self.notify(room);
        }
        Ok(json!(self.board.read_board(room, after)?))
    }
}
