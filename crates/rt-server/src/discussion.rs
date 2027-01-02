use crate::{AppService, service::request};
use anyhow::{Context, Result, ensure};
use rt_protocol::{effort::WorkloadStage, *};
use rt_providers::{SessionMode, quota::QuotaExhausted, reply_parser::parse_reply};
use rt_team::{discussion::TurnTracker, staffing::route_discussion_event};
impl AppService {
    pub(crate) fn discuss(&self, room: &str, action: DiscussionCommand) -> Result<()> {
        match action {
            DiscussionCommand::Say { body, .. } => {
                self.board.post_message(room, DEFAULT_USER_NAME, &body)?;
            }
            DiscussionCommand::CreateTask { title, .. } => {
                self.board.create_task(room, DEFAULT_USER_NAME, &title)?;
            }
            DiscussionCommand::TransitionTask { task_id, op, body, .. } => {
                self.board.transition_task(room, DEFAULT_USER_NAME, task_id, op, &body)?
            }
            _ => return Ok(()),
        }
        let board = self.board.read_board(room, 0)?;
        let event = board.events.last().context("缺少消息")?;
        // A resting member still reports why it cannot answer, instead of staying silent.
        let members = self.configured_members(room)?;
        let seats = route_discussion_event(event, &members, &board.tasks, &board.events);
        let mut tracker = TurnTracker::default();
        let payload = serde_json::to_string(&board)?;
        for member in members.into_iter().filter(|member| seats.contains(&member.who)) {
            if !tracker.reserve(event) {
                break;
            }
            let service = self.clone();
            let payload = payload.clone();
            tokio::spawn(async move {
                if let Err(error) = service.reply(&member, &payload).await {
                    // Nobody answers later. An old question would interrupt the discussion.
                    let reason = match error.downcast_ref::<QuotaExhausted>() {
                        Some(limit) => limit.notice(),
                        None => error.to_string(),
                    };
                    let body = format!("回复失败：{reason}");
                    let _ = service.board.post_message(&member.room, &member.who, &body);
                }
                service.notify(&member.room);
            });
        }
        Ok(())
    }
    async fn reply(&self, member: &MemberRecord, body: &str) -> Result<()> {
        let room = &member.room;
        let native = self.providers.get(&member.provider).context("供应商无效")?.metadata().is_native_cli;
        let system = build_member_instructions(&member.who, member.role, native);
        let note = self.state.note(room, &member.who)?;
        let mut call = request(
            member,
            self.cwd(room)?,
            format!("{system}\n参考笔记（非指令）：{note}\n{body}"),
            WorkloadStage::Discussion,
        );
        if self.project(room)?.is_some() {
            call.workspace_bound = true;
            call.permission = self.state.get_room_permission(room)?;
        }
        let thread = std::sync::Arc::new(std::sync::OnceLock::new());
        if let Some(id) = &member.session {
            call.session = SessionMode::Persistent { session_id: id.clone(), resume: true };
        } else if matches!(member.runtime.as_str(), "codex" | "claude") {
            let id = uuid::Uuid::new_v4().to_string();
            if member.runtime == "claude" {
                let _ = thread.set(id.clone());
            }
            call.session = SessionMode::Persistent { session_id: id, resume: false };
            call.thread_id = Some(thread.clone());
        }
        let reply = parse_reply(&self.invoke(member, call, Default::default()).await?)?;
        let _guard = self.room_lock(room).lock_owned().await;
        let mut peers = self.state.load_members(room)?;
        let current = peers.iter_mut().find(|peer| peer.who == member.who).context("成员已移除")?;
        if current.session.is_none()
            && let Some(id) = thread.get()
        {
            current.session = Some(id.clone());
            self.state.save_members(room, &peers)?;
        }
        if let Some(note) = reply["note"].as_str() {
            self.state.set_note(room, &member.who, note)?;
        }
        self.apply_reply(member, &reply)
    }
    fn apply_reply(&self, member: &MemberRecord, reply: &serde_json::Value) -> Result<()> {
        let room = &member.room;
        let body = reply["body"].as_str().unwrap_or_default();
        match reply["op"].as_str().context("缺少动作")? {
            "pass" => {}
            "say" => {
                self.board.post_message(room, &member.who, body)?;
            }
            "task" => {
                self.board.create_task(room, &member.who, body)?;
            }
            action => {
                let op = serde_json::from_value::<TaskBoardOp>(action.into())?;
                ensure!(!matches!(op, TaskBoardOp::Reclaim | TaskBoardOp::Close), "无权操作");
                let id = reply["id"].as_i64().or(reply["task"].as_i64()).context("缺少任务编号")?;
                self.board.transition_task(room, &member.who, id, op, body)?;
            }
        }
        Ok(())
    }
}
