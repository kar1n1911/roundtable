use crate::{
    Call, ControlPlane,
    Stage::{self, *},
    crd::RunSnapshot,
    parse, prompts, seats,
    waiting::{Limit, Terms, rests},
};
use anyhow::{Result, bail, ensure};
use rt_providers::quota::QuotaExhausted;
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

const CALL_LIMIT: Duration = Duration::from_secs(300);

pub(crate) struct Engine {
    pub terms: Terms,
    pub ports: HashMap<String, Option<u16>>,
    /// Seats that ran out of quota since this process started or resumed the run.
    pub limits: HashMap<String, Limit>,
    pub progressed: bool,
    pub run: RunSnapshot,
    pub plane: Arc<ControlPlane>,
    pub cancel: CancellationToken,
}
pub(crate) enum Ended {
    Completed,
    Waiting,
}
#[derive(Clone, Copy)]
pub(crate) struct Job(pub Stage, pub usize, pub usize);
type Jobs = JoinSet<(Job, Result<String>, u64)>;

impl Engine {
    pub fn event(&mut self, reason: &str, kind: &str, id: &str, message: &str) -> Result<()> {
        self.plane.record(&mut self.run, reason, kind, id, message)
    }
    pub async fn drive(&mut self) -> Result<Ended> {
        let mut jobs = JoinSet::new();
        loop {
            ensure!(!self.cancel.is_cancelled(), "用户取消");
            if self.run.delivery.status.phase == "Completed" {
                return Ok(Ended::Completed);
            }
            // Running calls may still succeed, so their results are collected first.
            let waiting = self.must_wait();
            if waiting && jobs.is_empty() {
                return Ok(Ended::Waiting);
            }
            ensure!(
                self.run.nodes.iter().any(|n| n.status.state != "Degraded"),
                "所有节点均不可用"
            );
            if !waiting && let Some(job) = self.next(jobs.is_empty())? {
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
                // Nobody else may write under the name of a resting seat.
                if let Some(i) = s.proposals.iter().position(|p| {
                    p.status.phase == "Pending" && !rests(&s.nodes, &p.spec.peer)
                }) {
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
                if let Some(change) = &self.terms.revision
                    && change.kind == "proposal"
                {
                    ensure!(
                        s.proposals[change.index].status.phase == "Submitted",
                        "提案修订失败"
                    );
                }
                for p in s.proposals.iter_mut().filter(|p| p.status.phase == "Pending") {
                    p.update().phase = "Failed".into();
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
        if stage != Proposal {
            self.note_absences()?;
        }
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
            permission: self.terms.permission,
            port: self.ports.get(&name).copied().flatten(),
            stage,
            peer: s.nodes[peer].spec.clone(),
            cwd: s.charter.spec.cwd.clone().into(),
            prompt: prompts::build(s, job, self.terms.revision.as_ref())?,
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
        let limit = result.as_ref().err().and_then(|e| e.downcast_ref::<QuotaExhausted>());
        if let Some(limit) = limit.cloned() {
            return self.cool(peer, (stage, i, &object), limit);
        }
        // A failed call takes the node out at once. An unusable answer is asked for once more.
        let degrade = result.is_err() || node.last_error.is_some();
        if self.terms.auto_mode && self.plane.auto_enabled.as_ref().is_some_and(|active| !active()) {
            self.terms.auto_mode = false;
        }
        let parsed = result.and_then(|raw| {
            ensure!(!raw.trim().is_empty(), "空响应");
            match stage {
                Proposal => parse::proposal(s, i, raw, ms),
                Critique => parse::critique(s, peer, i, raw, ms),
                Rfc => parse::rfc(s, peer, &raw, ms),
                Delivery => parse::delivery(s, peer, &raw, ms),
                _ => crate::work::accept(s, job, raw, ms, self.terms.auto_mode),
            }
        });
        match parsed {
            Ok((reason, kind)) => {
                self.progressed = true;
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
                if stage == Proposal {
                    s.proposals[i].update().duration_ms = ms;
                }
                self.release(stage, i, if degrade { "Failed" } else { "Pending" });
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

    /// Gives an unfinished step back. Finished attempts and critiques stay.
    pub fn release(&mut self, stage: Stage, i: usize, proposal: &str) {
        match stage {
            Proposal => self.run.proposals[i].update().phase = proposal.into(),
            Review => self.run.work_items[i].update().reviewer = None,
            Work => {
                let w = self.run.work_items[i].update();
                let fresh = w.attempts.is_empty();
                w.phase = if fresh { "Open" } else { "RevisionNeeded" }.into();
                w.claimed_by = None;
            }
            Finalize => self.run.work_items[i].update().phase = "Consulting".into(),
            _ => {}
        }
    }
}
