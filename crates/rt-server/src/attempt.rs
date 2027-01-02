use crate::{AppService, automation::Calls, draft_review::independent};
use anyhow::Result;
use rt_infra::git::GitRepo;
use rt_plan::{
    changes,
    checkpoint::Seat,
    failure::{Failure, Kind},
    runner::{self, Repair},
    sandbox::{Sandbox, Snapshot, snapshot},
    scheduler::*,
};
use rt_protocol::*;
use rt_team::staffing::enabled;
use serde_json::Value;
use std::path::Path;

pub(crate) struct Staff {
    pub worker: MemberRecord,
    pub reviewer: MemberRecord,
    pub backup: Option<MemberRecord>,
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
        plan: &crate::plans::Plan,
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
        let ledger =
            rt_plan::balance::Ledger::derive(&plan.automation.drafting, &plan.tasks, &plan.spec, &members);
        let terms = Terms {
            quotas: &quotas,
            configs: &calls.configs,
            ledger: &ledger,
            features: calls.features,
            started: true,
        };
        let choose = |members, kind, author| terms.pick(members, kind, author, None);
        let work = kind(task);
        let worker = match author.filter(|_| saved.as_ref().is_some_and(|saved| saved.is_frozen())) {
            // The draft is complete, so its author does not have to answer.
            Some(author) => author,
            None => {
                let fixed = named(&row["replacement"]["worker"]);
                if row["replacement"]["worker"].is_string() && fixed.is_none() {
                    return Err(missing("指定的执行者不可用"));
                }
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
        let previous = named(&row["reviewer"])
            .filter(|m| started && independent(&calls.configs, worker, m))
            .map(|m| m.who.as_str());
        let reviewer = match fixed {
            // The choice of the user stands while the account rests. The task waits for it then.
            Some(member) if independent(&calls.configs, worker, member) => member,
            _ if row["replacement"]["reviewer"].is_string() => {
                return Err(missing("指定的复核者不再符合独立性要求"));
            }
            _ => match terms.pick(&members, TaskKind::Review, Some(worker), previous) {
                Choice::Ready(m) | Choice::Resting(m) => m,
                Choice::Missing => return Err(missing("没有可用复核者")),
            },
        };
        let cross = other_company(&calls.configs, worker, reviewer);
        let alternatives: Vec<_> = members
            .iter()
            .filter(|m| {
                fixed.is_none()
                    && m.who != reviewer.who
                    && independent(&calls.configs, worker, m)
                    && (!cross || other_company(&calls.configs, worker, m))
            })
            .cloned()
            .collect();
        let backup = match terms.pick(&alternatives, TaskKind::Review, Some(worker), None) {
            Choice::Ready(m) => Some(m.clone()),
            _ => None,
        };
        Ok(Staff {
            worker: worker.clone(),
            reviewer: reviewer.clone(),
            backup,
        })
    }

    pub(crate) async fn attempt(
        &self,
        root: &Path,
        (task, runner): (&PlanTaskSpec, &str),
        staff: &Staff,
        (retry, repair): (&runner::TaskRetryContext, &mut Repair),
        calls: &Calls<'_>,
    ) -> Result<String> {
        let git = &GitRepo::new(root);
        let scratch = &repair.scratch.clone();
        runner::run_attempt(
            root,
            task,
            runner,
            calls.cancel,
            Some(retry),
            repair,
            |path, review, prompt| {
                let peer = if review { &staff.reviewer } else { &staff.worker };
                let path = path.to_owned();
                async move {
                    if !review {
                        return calls.ask(peer, &path, prompt, true, false).await;
                    }
                    let scan = path.clone();
                    let before = tokio::task::spawn_blocking(move || snapshot(&scan)).await??;
                    // A fresh copy prevents the first reviewer from affecting the second.
                    let copy = match &staff.backup {
                        Some(backup) => {
                            let files = before.keys().cloned().collect();
                            Some((backup, Sandbox::prepare(scratch.as_deref(), &path, files).await?))
                        }
                        None => None,
                    };
                    let reply = calls.ask(peer, &path, prompt.clone(), false, true).await;
                    let reply = only_read(git, &path, &before, reply, calls).await;
                    match copy {
                        Some((backup, copy)) if reply.as_ref().is_err_and(|e| Kind::of(e) == Kind::Format) => {
                            let reply = calls.ask_backup(backup, &copy.root, prompt).await;
                            only_read(git, &copy.root, &before, reply, calls).await
                        }
                        _ => reply,
                    }
                }
            },
        )
        .await
    }
}

/// The verdict of a reviewer that changed the files it judged is worth nothing.
async fn only_read(
    git: &GitRepo,
    copy: &Path,
    before: &Snapshot,
    reply: Result<String>,
    calls: &Calls<'_>,
) -> Result<String> {
    let text = reply?;
    match changes::changed(git, copy, before, &[]).await {
        Ok(_) => Ok(text),
        // Git failed, which is not the reviewer's doing.
        Err(error) if Kind::of(&error) == Kind::Environment => Err(error),
        Err(_) => {
            if let Some(work) = calls.spent.lock().last_mut() {
                work.verdict = None;
            }
            Err(Failure(Kind::Format, "复核者改动了项目副本".into()).into())
        }
    }
}
