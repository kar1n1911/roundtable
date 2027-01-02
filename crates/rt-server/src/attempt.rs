use crate::{AppService, automation::Calls};
use anyhow::Result;
use rt_plan::{
    failure::{Failure, Kind},
    runner::{self, Repair},
    scheduler::*,
};
use rt_protocol::*;
use std::path::Path;

impl AppService {
    pub(crate) async fn attempt(
        &self,
        root: &Path,
        task: &PlanTaskSpec,
        runner: &str,
        members: &[MemberRecord],
        (retry, repair): (&runner::TaskRetryContext, &mut Repair),
        calls: &Calls<'_>,
    ) -> Result<String> {
        let quotas = self.quota.read().clone();
        let worker = worker_for(members, &quotas, task, true)
            .ok_or_else(|| Failure(Kind::Quota, "执行者额度不足".into()))?;
        let reviewer = assign_with_config(
            members,
            &quotas,
            TaskKind::Review,
            Some(worker),
            true,
            &calls.configs,
        )
        .ok_or_else(|| Failure(Kind::Quota, "复核者额度不足".into()))?;
        runner::run_attempt(
            root,
            task,
            runner,
            calls.cancel,
            Some(retry),
            repair,
            |path, review, prompt| {
                let peer = if review { reviewer } else { worker };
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
            },
        )
        .await
    }
}
