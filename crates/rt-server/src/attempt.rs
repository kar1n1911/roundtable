use crate::{AppService, automation::Calls, draft_review::independent};
use anyhow::Result;
use rt_plan::{
    checkpoint::Seat,
    failure::{Failure, Kind},
    runner::{self, Repair},
    scheduler::*,
};
use rt_protocol::*;
use rt_team::staffing::enabled;
use serde_json::Value;
use std::path::Path;

pub(crate) struct Staff {
    pub worker: MemberRecord,
    pub reviewer: MemberRecord,
}
fn missing(text: &str) -> anyhow::Error {
    Failure(Kind::Environment, text.into()).into()
}

impl AppService {
    /// Chooses who works and who reviews. Work that began stays with its member, even while the
    /// account rests. Fails as a quota error only when waiting can help.
    pub(crate) fn staff(
        &self,
        task: &PlanTaskSpec,
        (row, started): (&Value, bool),
        members: &[MemberRecord],
        repair: &mut Repair,
        calls: &Calls<'_>,
    ) -> Result<Staff> {
        let members = self.with_cooldowns(members.to_vec())?;
        let quotas = self.quota.read().clone();
        let named = |name: &Value| members.iter().find(|m| name == m.who.as_str() && enabled(m));
        let saved = match &repair.store {
            Some(store) => store.load()?,
            None => None,
        };
        let author = saved
            .as_ref()
            .and_then(|saved| members.iter().find(|m| enabled(m) && saved.stamp.author.matches(m)));
        let choose = |members, kind, author| choose(members, &quotas, kind, author, true, &calls.configs);
        let work = kind(task);
        let worker = match author.filter(|_| saved.as_ref().is_some_and(|saved| saved.is_frozen())) {
            // The draft is complete, so its author does not have to answer.
            Some(author) => author,
            None => {
                let fixed = named(&row["replacement"]["worker"]);
                let original = || named(&row["worker"]).filter(|_| started);
                let choice = match fixed {
                    Some(member) => choose(std::slice::from_ref(member), work, None),
                    None if !task.owner.is_empty() => match named(&task.owner.as_str().into()) {
                        Some(owner) => choose(std::slice::from_ref(owner), work, None),
                        None => Choice::Missing,
                    },
                    None => match original().map(|member| choose(std::slice::from_ref(member), work, None)) {
                        None | Some(Choice::Missing) => choose(&members, work, None),
                        Some(choice) => choice,
                    },
                };
                match choice {
                    Choice::Ready(member) => member,
                    Choice::Resting(member) => {
                        calls.available(member, false)?;
                        member
                    }
                    Choice::Missing => return Err(missing("没有可用执行者")),
                }
            }
        };
        if let Some(store) = &mut repair.store {
            if saved.is_some() && author.is_none_or(|author| author.who != worker.who) {
                store.clear()?;
                repair.remarks.push("执行者已变化，上次的修改已丢弃".into());
            }
            store.stamp.author = Seat::from(worker);
        }
        let fixed = named(&row["replacement"]["reviewer"]);
        let reviewer = match fixed.filter(|peer| independent(&calls.configs, worker, peer)) {
            Some(reviewer) => reviewer,
            None => match choose(&members, TaskKind::Review, Some(worker)) {
                // The task can still be implemented while its reviewer rests.
                Choice::Ready(member) | Choice::Resting(member) => member,
                Choice::Missing => return Err(missing("没有可用复核者")),
            },
        };
        Ok(Staff { worker: worker.clone(), reviewer: reviewer.clone() })
    }

    pub(crate) async fn attempt(
        &self,
        root: &Path,
        (task, runner): (&PlanTaskSpec, &str),
        staff: &Staff,
        (retry, repair): (&runner::TaskRetryContext, &mut Repair),
        calls: &Calls<'_>,
    ) -> Result<String> {
        runner::run_attempt(root, task, runner, calls.cancel, Some(retry), repair, |path, review, prompt| {
            let peer = if review { &staff.reviewer } else { &staff.worker };
            let path = path.to_owned();
            async move {
                let work = if review { TaskKind::Review } else { kind(task) };
                let before = calls.used();
                let result = calls.ask(peer, &path, prompt, !review, review).await;
                if let Some(reading) = self.quota.write().get_mut(&peer.who) {
                    reading.remaining_percent -=
                        rt_providers::profile(&peer.runtime).cost[&work] * (calls.used() - before) as f64;
                }
                result
            }
        })
        .await
    }
}
