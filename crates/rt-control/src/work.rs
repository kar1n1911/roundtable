use crate::{
    Stage::*,
    controllers::{Engine, Job},
    crd::*,
    parse, seats,
};
use anyhow::{Result, ensure};
use serde::Deserialize;

impl Engine {
    pub fn next_work(&mut self) -> Result<Option<Job>> {
        let s = &self.run;
        let ready = |i: usize| s.nodes[i].status.state == "Ready";
        let healthy = s
            .nodes
            .iter()
            .filter(|n| n.status.state != "Degraded")
            .count();
        for (i, w) in s.work_items.iter().enumerate() {
            if s.nodes
                .iter()
                .any(|n| n.status.active_lease.as_ref() == Some(&w.meta.name))
            {
                continue;
            }
            let owner = w.status.claimed_by.as_ref();
            let peers = 0..s.nodes.len();
            match w.status.phase.as_str() {
                "PeerReview" => {
                    let author = w.status.attempts.last().unwrap();
                    let reviewer =
                        seats::reviewer(&s.nodes, &author.worker, &author.worker_company, 0)
                            .or_else(|| peers.filter(|_| healthy == 1).find(|&j| ready(j)));
                    if let Some(j) = reviewer {
                        if s.nodes[j].meta.name == author.worker {
                            let id = w.meta.name.clone();
                            self.event(
                                "SinglePeer",
                                "WorkItem",
                                &id,
                                "仅剩一个节点，使用独立会话自审",
                            )?;
                        }
                        return Ok(Some(Job(Review, j, i)));
                    }
                }
                "Consulting" => {
                    let c = w.status.consults.last().unwrap();
                    let target = if c.reply.is_empty() {
                        Some(&c.to_peer)
                    } else {
                        owner
                    };
                    let preferred = s
                        .nodes
                        .iter()
                        .position(|n| Some(&n.meta.name) == target && n.status.state != "Degraded");
                    let j = preferred.or_else(|| peers.clone().find(|&j| ready(j)));
                    if let Some(j) = j.filter(|&j| ready(j)) {
                        return Ok(Some(Job(
                            if c.reply.is_empty() {
                                Consult
                            } else {
                                Finalize
                            },
                            j,
                            i,
                        )));
                    }
                }
                "Open" | "RevisionNeeded" => {
                    if !w.spec.deps.iter().all(|d| {
                        s.work_items
                            .iter()
                            .any(|u| u.meta.name == *d && u.status.phase == "Integrated")
                    }) {
                        continue;
                    }
                    let j = peers
                        .filter(|&j| ready(j))
                        .max_by_key(|&j| {
                            let name = &s.nodes[j].meta.name;
                            (
                                Some(name) == owner,
                                !s.work_items.iter().any(|u| {
                                    w.spec.deps.contains(&u.meta.name)
                                        && u.status.claimed_by.as_ref() == Some(name)
                                }),
                            )
                        })
                        .unwrap();
                    let name = s.nodes[j].meta.name.clone();
                    let id = w.meta.name.clone();
                    let status = self.run.work_items[i].update();
                    status.phase = "Claimed".into();
                    status.claimed_by = Some(name.clone());
                    status.reviewer = None;
                    self.event("SelfClaimed", "WorkItem", &id, &name)?;
                    return Ok(Some(Job(Work, j, i)));
                }
                _ => {}
            }
        }
        Ok(None)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Question {
    to_work_item: String,
    question: String,
}

pub fn accept(
    s: &mut RunSnapshot,
    Job(stage, j, i): Job,
    raw: String,
    ms: u64,
    auto_mode: bool,
) -> Result<(&'static str, &'static str)> {
    let node = &s.nodes[j];
    let name = node.meta.name.clone();
    let company = node.spec.company.clone();
    let item = &s.work_items[i];
    let value = parse::value(&raw);
    let reason = match stage {
        Work => {
            let mut output = value["draft"].as_str().unwrap_or(&raw).to_owned();
            let mut ask = serde_json::from_value::<Question>(value["consult"].clone()).ok();
            if let Some(c) =
                regex::Regex::new(r#"<consult to="([^"]+)">([\s\S]+?)</consult>"#)?.captures(&raw)
            {
                ask = Some(Question {
                    to_work_item: c[1].into(),
                    question: c[2].into(),
                });
                output = output.replace(&c[0], "");
            }
            if ask.is_none() && item.status.consults.is_empty() {
                ask = item.spec.deps.first().map(|d| Question {
                    to_work_item: d.clone(),
                    question: format!("{} 需要遵守上游哪些接口约束或例外？", item.spec.title),
                });
            }
            let consult = ask.and_then(|q| {
                let target = s
                    .work_items
                    .iter()
                    .find(|u| u.meta.name == q.to_work_item)?;
                let to = target.status.claimed_by.as_ref()?;
                if to == &name
                    || q.question.trim().is_empty()
                    || !s
                        .nodes
                        .iter()
                        .any(|n| &n.meta.name == to && n.status.state != "Degraded")
                {
                    return None;
                }
                Some(PeerConsult {
                    from_peer: name.clone(),
                    to_peer: to.clone(),
                    to_work_item: q.to_work_item,
                    question: q.question,
                    ..Default::default()
                })
            });
            let w = s.work_items[i].update();
            ensure!(
                !output.trim().is_empty() || consult.is_some(),
                "缺少工作成果"
            );
            w.attempts.push(WorkAttempt {
                attempt: w.attempts.len() as u32 + 1,
                worker: name,
                worker_company: company,
                output_markdown: output,
                duration_ms: ms,
                review: None,
            });
            if let Some(c) = consult {
                w.consults.push(c);
                w.phase = "Consulting".into();
                "ConsultRequested"
            } else {
                w.phase = "PeerReview".into();
                "ReviewRequested"
            }
        }
        Consult => {
            let c = s.work_items[i].update().consults.last_mut().unwrap();
            c.to_peer = name;
            c.reply = raw;
            c.duration_ms = ms;
            "ConsultAnswered"
        }
        Finalize => {
            let w = s.work_items[i].update();
            let a = w.attempts.last_mut().unwrap();
            a.output_markdown = raw;
            a.duration_ms += ms;
            a.worker = name.clone();
            a.worker_company = company;
            w.claimed_by = Some(name);
            w.phase = "PeerReview".into();
            "ReviewRequested"
        }
        Review => {
            let verdict = parse::verdict(&value)?;
            let critique = value["critique"].as_str().unwrap_or(&raw).to_owned();
            let w = s.work_items[i].update();
            let a = w.attempts.last_mut().unwrap();
            a.review = Some(WorkReview {
                reviewer: name,
                reviewer_company: company,
                verdict: verdict.into(),
                critique,
                duration_ms: ms,
            });
            let limit = if auto_mode { 4 } else { 2 };
            let stalled = w.attempts.len() >= 3
                && w.attempts.windows(2).rev().take(2).all(|pair| {
                    pair[0].output_markdown.trim() == pair[1].output_markdown.trim()
                        || pair[0]
                            .review
                            .as_ref()
                            .zip(pair[1].review.as_ref())
                            .is_some_and(|(x, y)| {
                                !x.critique.is_empty() && x.critique == y.critique
                            })
                });
            let a = w.attempts.last().unwrap();
            if verdict == "DISPUTE" && a.attempt < limit && !stalled {
                w.phase = "RevisionNeeded".into();
                "RevisionNeeded"
            } else {
                w.phase = "Integrated".into();
                w.final_markdown = a.output_markdown.clone();
                if verdict == "OK" {
                    "Integrated"
                } else {
                    "ReviewLimit"
                }
            }
        }
        _ => unreachable!(),
    };
    Ok((reason, "WorkItem"))
}

#[cfg(test)]
mod tests;
