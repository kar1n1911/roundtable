use crate::{
    Call, ControlPlane,
    Stage::{self, *},
    crd::RunSnapshot,
    parse, prompts, seats,
};
use anyhow::{Result, bail, ensure};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

const CALL_LIMIT: Duration = Duration::from_secs(300);

pub(crate) struct Engine {
    pub auto_mode: bool,
    pub revision: Option<crate::revision::Revision>,
    pub permission: rt_protocol::WorkspacePermission,
    pub ports: std::collections::HashMap<String, Option<u16>>,
    pub run: RunSnapshot,
    pub plane: Arc<ControlPlane>,
    pub cancel: CancellationToken,
}
#[derive(Clone, Copy)]
pub(crate) struct Job(pub Stage, pub usize, pub usize);
type Jobs = JoinSet<(Job, Result<String>, u64)>;

impl Engine {
    pub fn event(&mut self, reason: &str, kind: &str, id: &str, message: &str) -> Result<()> {
        self.plane.record(&mut self.run, reason, kind, id, message)
    }
    pub async fn drive(&mut self) -> Result<()> {
        let mut jobs = JoinSet::new();
        loop {
            ensure!(!self.cancel.is_cancelled(), "用户取消");
            ensure!(
                self.run.nodes.iter().any(|n| n.status.state != "Degraded"),
                "所有节点均不可用"
            );
            if self.run.delivery.status.phase == "Completed" {
                return Ok(());
            }
            if let Some(job) = self.next(jobs.is_empty())? {
                self.launch(job, &mut jobs)?;
                continue;
            }
            ensure!(!jobs.is_empty(), "没有可调度的任务");
            let (job, result, ms) = tokio::select! {
            _=self.cancel.cancelled()=>bail!("用户取消"),
            result=jobs.join_next()=>result.unwrap()?,
            };
            self.complete(job, result, ms)?;
        }
    }

    fn next(&mut self, idle: bool) -> Result<Option<Job>> {
        let s = &mut self.run;
        let ready = |i: usize| s.nodes[i].status.state == "Ready";
        let Some(peer) = (0..s.nodes.len()).find(|&i| ready(i)) else {
            return Ok(None);
        };
        match s.charter.status.phase.as_str() {
            "Proposing" => {
                if let Some(i) = s.proposals.iter().position(|p| p.status.phase == "Pending") {
                    let author = s
                        .nodes
                        .iter()
                        .position(|n| {
                            n.meta.name == s.proposals[i].spec.peer && n.status.state == "Ready"
                        })
                        .or_else(|| {
                            s.nodes.iter().position(|n| {
                                n.spec.company == s.proposals[i].spec.company
                                    && n.status.state == "Ready"
                            })
                        })
                        .unwrap_or(peer);
                    return Ok(Some(Job(Proposal, author, i)));
                }
                if !idle {
                    return Ok(None);
                }
                if let Some(change) = &self.revision
                    && change.kind == "proposal"
                {
                    ensure!(
                        s.proposals
                            .iter()
                            .any(|p| (p.meta.name == change.id || p.spec.peer == change.id)
                                && p.status.phase == "Submitted"),
                        "提案修订失败"
                    );
                }
                s.charter.update().phase = "ConvergingRfc".into();
                s.rfc.update().phase = "Critiquing".into();
                self.event("Critiquing", "Rfc", "shared", "匿名交叉审阅")?;
            }
            "ConvergingRfc" => {
                if s.rfc.status.phase == "Critiquing" {
                    for (i, p) in s.proposals.iter().enumerate() {
                        if p.status.phase != "Submitted"
                            || s.rfc
                                .status
                                .critiques
                                .iter()
                                .any(|c| c.target_peer == p.spec.peer)
                            || s.nodes
                                .iter()
                                .any(|n| n.status.active_lease.as_ref() == Some(&p.meta.name))
                        {
                            continue;
                        }
                        if let Some(j) =
                            seats::reviewer(&s.nodes, &p.spec.peer, &p.spec.company, i + 1)
                        {
                            return Ok(Some(Job(Critique, j, i)));
                        }
                    }
                    if !idle {
                        return Ok(None);
                    }
                    s.rfc.update().phase = "Synthesizing".into();
                    self.event("Synthesizing", "Rfc", "shared", "综合提案及分歧")?;
                } else if idle {
                    return Ok(Some(Job(Rfc, peer, 0)));
                } else {
                    return Ok(None);
                }
            }
            "ExecutingWork" => {
                if !s.work_items.iter().all(|w| w.status.phase == "Integrated") {
                    return self.next_work();
                }
                s.charter.update().phase = "Unifying".into();
                s.delivery.update().phase = "Unifying".into();
                self.event("Unifying", "Delivery", "result", "整合全部已复核成果")?;
            }
            "Unifying" => return Ok(idle.then_some(Job(Delivery, peer, 0))),
            _ => bail!("未知阶段"),
        }
        self.next(idle)
    }

    fn launch(&mut self, job: Job, jobs: &mut Jobs) -> Result<()> {
        let Job(stage, peer, i) = job;
        let s = &mut self.run;
        let object = match stage {
            Proposal | Critique => s.proposals[i].meta.name.clone(),
            Rfc => "shared".into(),
            Delivery => "result".into(),
            _ => s.work_items[i].meta.name.clone(),
        };
        let name = s.nodes[peer].meta.name.clone();
        let status = s.nodes[peer].update();
        status.state = "Busy".into();
        status.active_lease = Some(object.clone());
        match stage {
            Proposal => s.proposals[i].update().phase = "Running".into(),
            Work | Finalize => s.work_items[i].update().phase = "InProgress".into(),
            Consult => s.work_items[i].update().phase = "Consulting".into(),
            Review => s.work_items[i].update().reviewer = Some(name.clone()),
            _ => {}
        }
        let call = Call {
            permission: self.permission,
            port: self.ports.get(&name).copied().flatten(),
            stage,
            peer: s.nodes[peer].spec.clone(),
            cwd: s.charter.spec.cwd.clone().into(),
            prompt: prompts::build(s, job, self.revision.as_ref())?,
            object: object.clone(),
            attempt: s.work_items.get(i).map_or(0, |w| w.status.attempts.len()),
        };
        self.event("Leased", "PeerNode", &name, &format!("{stage:?}: {object}"))?;
        let executor = self.plane.executor.clone();
        let token = self.cancel.child_token();
        jobs.spawn(async move {
            let start = Instant::now();
            let result = tokio::time::timeout(CALL_LIMIT, executor.invoke(call, token.clone()))
                .await
                .unwrap_or_else(|_| {
                    token.cancel();
                    Err(anyhow::anyhow!("调用超过 {} 秒", CALL_LIMIT.as_secs()))
                });
            (job, result, start.elapsed().as_millis() as u64)
        });
        Ok(())
    }

    fn complete(&mut self, job: Job, result: Result<String>, ms: u64) -> Result<()> {
        let Job(stage, peer, i) = job;
        let s = &mut self.run;
        let name = s.nodes[peer].meta.name.clone();
        let node = s.nodes[peer].update();
        let object = node.active_lease.take().unwrap();
        node.state = "Ready".into();
        // A failed call takes the node out at once. An unusable answer is asked for once more.
        let degrade = result.is_err() || node.last_error.is_some();
        if self.auto_mode && self.plane.auto_enabled.as_ref().is_some_and(|active| !active()) {
            self.auto_mode = false;
        }
        let parsed = result.and_then(|raw| {
            ensure!(!raw.trim().is_empty(), "空响应");
            match stage {
                Proposal => parse::proposal(s, i, raw, ms),
                Critique => parse::critique(s, peer, i, raw, ms),
                Rfc => parse::rfc(s, peer, &raw, ms),
                Delivery => parse::delivery(s, peer, &raw, ms),
                _ => crate::work::accept(s, job, raw, ms, self.auto_mode),
            }
        });
        match parsed {
            Ok((reason, kind)) => {
                let node = s.nodes[peer].update();
                node.completed_calls += 1;
                node.last_error = None;
                self.event(reason, kind, &object, &format!("{name} · {ms} ms"))
            }
            Err(err) => {
                let node = s.nodes[peer].update();
                if degrade {
                    node.state = "Degraded".into();
                }
                node.last_error = Some(err.to_string());
                match stage {
                    Proposal => {
                        let p = s.proposals[i].update();
                        p.phase = if degrade { "Failed" } else { "Pending" }.into();
                        p.duration_ms = ms;
                    }
                    Review => s.work_items[i].update().reviewer = None,
                    Work => {
                        let w = s.work_items[i].update();
                        w.phase = if w.attempts.is_empty() {
                            "Open"
                        } else {
                            "RevisionNeeded"
                        }
                        .into();
                        w.claimed_by = None;
                    }
                    _ => {}
                }
                self.event(
                    if degrade {
                        "NodeFailover"
                    } else {
                        "InvalidResponse"
                    },
                    "PeerNode",
                    &name,
                    &format!("{stage:?} {object}: {err}"),
                )
            }
        }
    }
}
