//! Quota commands of the user. MCP tools and members never reach them.
use super::{
    pause::{DRAFT_FILE, DRAFT_REVIEW, PLAN_FILE, PausedPlan, REVIEWING, jitter},
    policy,
};
use crate::{AppService, draft::DraftJob, draft_review::{independent, other_model}};
use anyhow::{Context, Result, bail, ensure};
use rt_infra::storage::CheckpointId;
use rt_plan::{
    checkpoint::Seat,
    scheduler::{Choice, choose, kind},
};
use rt_protocol::*;
use rt_providers::config::Configs;
use rt_team::staffing::{enabled, ready};
use serde_json::{Value, json};

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl AppService {
    pub(crate) async fn quota_rpc(&self, method: &str, params: Value) -> Result<Value> {
        let room = match method {
            "quota.status" => return Ok(json!(self.quota_status()?)),
            "quota.set_auto_resume" => {
                self.set_auto_resume(params["enabled"].as_bool().context("缺少 enabled")?)?;
                self.notify_all()?;
                return Ok(json!(self.quota_status()?));
            }
            "quota.resume" => {
                let wait: QuotaWaitRequest = serde_json::from_value(params)?;
                self.resume_wait(&wait.room, &wait.wait_id, true, now()).await?;
                wait.room
            }
            "quota.stop" => {
                let wait: QuotaWaitRequest = serde_json::from_value(params)?;
                let _guard = self.room_lock(&wait.room).lock_owned().await;
                let found = self.find_wait(&wait.room, &wait.wait_id)?;
                ensure!(found.state != WaitState::Resuming, "正在继续，请直接停止或取消这项工作");
                self.give_to_user(&wait.room, &wait.wait_id, "已停止自动继续")?;
                wait.room
            }
            "quota.replace" => {
                let change: QuotaReplaceRequest = serde_json::from_value(params)?;
                self.replace_member(&change).await?;
                self.resume_wait(&change.room, &change.wait_id, true, now()).await?;
                change.room
            }
            _ => bail!("未知方法 {method}"),
        };
        Ok(json!(self.snapshot(&room, 0)?))
    }

    /// Waits follow the setting at once, so the time they show is always the real one.
    pub(crate) fn set_auto_resume(&self, auto: bool) -> Result<()> {
        self.state.set_auto_resume_quota(auto)?;
        let now = now();
        let accounts = self.state.quota_cooldowns(now)?;
        for wait in self.state.quota_waits(None)? {
            let until = accounts.iter().find(|a| a.key == wait.quota_key).map(|a| a.sleep_until_ms);
            let next = policy::schedule(&wait.limit, until, wait.waits, auto, now, jitter());
            self.reschedule(&wait, next)?;
        }
        Ok(())
    }

    /// Hands the waiting step to another member. The engine still insists on two independent seats.
    async fn replace_member(&self, change: &QuotaReplaceRequest) -> Result<()> {
        let room = &change.room;
        let _guard = self.room_lock(room).lock_owned().await;
        let wait = self.find_wait(room, &change.wait_id)?;
        ensure!(wait.state != WaitState::Resuming && !self.wait_busy(&wait)?, "房间忙，请稍后再换成员");
        if wait.kind == WaitKind::Converge {
            let (who, key) = self.replace_in_run(&wait, &change.member)?;
            return self.hand_over(&wait, &who, key);
        }
        let members = self.enabled_members(room)?;
        let member = members.iter().find(|m| m.who == change.member).context("成员不存在")?;
        ensure!(member.who != wait.who, "请选择其他成员");
        ensure!(enabled(member) && member.runtime != "orca-session", "该成员不能接手");
        ensure!(ready(member), "该成员的额度也不足");
        let configs = rt_providers::config::load(&self.data_dir)?;
        match wait.kind {
            WaitKind::Plan => self.replace_in_plan(&wait, member, &members, &configs)?,
            WaitKind::Draft => self.replace_in_draft(&wait, member, &members, &configs)?,
            _ => self.replace_in_study(&wait, member, &members, &configs)?,
        }
        self.hand_over(&wait, &member.who, super::member_key(member, &configs))
    }
    fn hand_over(&self, wait: &QuotaWait, who: &str, key: String) -> Result<()> {
        self.state.update_wait(&wait.room, &wait.id, |item| {
            item.who = who.into();
            // The former account keeps resting when this goes on.
            item.quota_key = key;
        })?;
        self.notify(&wait.room);
        Ok(())
    }

    fn replace_in_plan(
        &self,
        wait: &QuotaWait,
        member: &MemberRecord,
        members: &[MemberRecord],
        configs: &Configs,
    ) -> Result<()> {
        let lease = self.state.plan_lease(&wait.room)?;
        let mut plan = self.load_plan(&wait.room)?;
        ensure!(plan.version.to_string() == wait.target, "计划已变化");
        plan.automation.lease_revision = lease.revision;
        let id = wait.task_id.as_deref().context("缺少任务编号")?;
        let task = plan.spec.tasks.iter().find(|task| task.id == id).context("任务不匹配")?.clone();
        let store = self.task_store(&plan, id, 0)?;
        let checkpoint = CheckpointId::from(wait);
        let mut paused: PausedPlan = self.load_checkpoint(&checkpoint, PLAN_FILE)?;
        let row = plan.tasks.iter_mut().find(|row| row["id"] == id).context("任务不匹配")?;
        if !row["replacement"].is_object() {
            row["replacement"] = json!({});
        }
        let quotas = self.quota.read().clone();
        if wait.stage == REVIEWING {
            let saved = store.load()?;
            let author = match &saved {
                Some(saved) => members.iter().find(|m| saved.stamp.author.matches(m)),
                None => members.iter().find(|m| row["worker"] == m.who.as_str()),
            };
            let author = author.context("执行者已变化")?;
            ensure!(independent(configs, author, member), "执行者不能复核自己的修改，请选择其他模型");
            let pool = rt_plan::scheduler::Terms {
                quotas: &quotas, configs, ledger: &Default::default(), features: None, started: true,
            };
            let pick = pool.pick(members, TaskKind::Review, Some(author), Some(&member.who));
            ensure!(matches!(pick, Choice::Ready(m) if m.who == member.who), "请选择符合独立性和额度要求的复核者");
            row["replacement"]["reviewer"] = json!(member.who);
            paused.seats = vec![Seat::from(member), Seat::from(author)];
        } else {
            let fits = choose(std::slice::from_ref(member), &quotas, kind(&task), None, true, configs);
            ensure!(matches!(fits, Choice::Ready(_)), "该成员不能执行任务");
            let reviewer = choose(members, &quotas, TaskKind::Review, Some(member), true, configs);
            ensure!(!matches!(reviewer, Choice::Missing), "换成该成员后没有可用复核者");
            row["replacement"] = json!({"worker":member.who});
            // The former author may have to review now, so none of that work can stay.
            store.clear()?;
            paused.seats = vec![Seat::from(member)];
            self.state.update_wait(&wait.room, &wait.id, |item| item.kept.clear())?;
        }
        self.save_checkpoint(&checkpoint, PLAN_FILE, &paused)?;
        self.save_plan(&plan)
    }

    fn replace_in_draft(
        &self,
        wait: &QuotaWait,
        member: &MemberRecord,
        members: &[MemberRecord],
        configs: &Configs,
    ) -> Result<()> {
        let checkpoint = CheckpointId::from(wait);
        let mut job: DraftJob = self.load_checkpoint(&checkpoint, DRAFT_FILE)?;
        let old = job.progress.author.clone().context("起草成员已变化")?;
        if wait.stage == DRAFT_REVIEW {
            let author = members.iter().find(|m| old.matches(m)).context("起草成员已变化")?;
            let former = job.progress.former.iter().any(|seat| seat.who == member.who);
            ensure!(!former && member.who != author.who && other_model(configs, author, member), "起草者不能审阅自己的草案，请选择其他模型");
            job.progress.reviewer = Some(Seat::from(member));
            job.seats = vec![Seat::from(member), old];
        } else {
            if job.progress.corrections + job.progress.objections > 0 {
                job.progress.former.push(old);
            }
            job.progress.author = Some(Seat::from(member));
            job.seats = vec![Seat::from(member)];
        }
        self.save_checkpoint(&checkpoint, DRAFT_FILE, &job)
    }
}
