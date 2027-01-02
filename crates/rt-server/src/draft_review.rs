use crate::{
    automation::{Automation, Calls},
    draft::DraftProgress,
};
use anyhow::{Context, Result};
use rt_plan::{
    checkpoint::Seat,
    failure::{Failure, Kind, clean, verdict},
    gates, schema,
};
use rt_protocol::*;
use rt_providers::{config, quota::QuotaExhausted};
use serde_json::{Value, json};
use std::path::Path;

/// The model behind a member, when it is known for certain.
fn identity(cfg: &config::Configs, m: &MemberRecord) -> Option<String> {
    if cfg.get(&m.runtime).is_some_and(|c| {
        c.custom && c.kind.as_deref() == Some("cli") && !c.args.iter().any(|arg| arg.contains("{model}"))
    }) {
        return None;
    }
    let model = m.model.rsplit('/').next()?.trim().to_ascii_lowercase();
    (!matches!(
        model.as_str(),
        "" | "auto" | "default" | "unknown" | "latest" | "opus" | "sonnet" | "haiku" | "fable"
    ) && m.runtime != "orca-session")
        .then_some(model)
}
fn other_vendor(cfg: &config::Configs, a: &MemberRecord, b: &MemberRecord) -> bool {
    config::company(cfg, &a.runtime, &a.model) != config::company(cfg, &b.runtime, &b.model)
}
pub fn other_model(cfg: &config::Configs, a: &MemberRecord, b: &MemberRecord) -> bool {
    identity(cfg, a).is_some_and(|one| identity(cfg, b).is_some_and(|two| one != two))
}
/// Whether the user may let `b` review the work of `a`.
pub fn independent(cfg: &config::Configs, a: &MemberRecord, b: &MemberRecord) -> bool {
    a.who != b.who && (other_vendor(cfg, a, b) || other_model(cfg, a, b))
}
/// May return a resting member, because a missing quota must not lower the independence.
fn reviewer<'a>(
    members: &'a [MemberRecord],
    author: &MemberRecord,
    progress: &DraftProgress,
    cfg: &config::Configs,
) -> Option<&'a MemberRecord> {
    let allowed = |m: &&MemberRecord| {
        m.who != author.who
            && rt_team::staffing::enabled(m)
            && other_model(cfg, author, m)
            && !progress
                .former
                .iter()
                .any(|seat| seat.who == m.who || seat.model == m.model)
    };
    let chosen = progress.reviewer.as_ref();
    members.iter().filter(allowed).max_by_key(|m| {
        let chosen = chosen.is_some_and(|seat| seat.matches(m));
        (chosen, other_vendor(cfg, m, author), rt_team::staffing::ready(m))
    })
}
/// The best architect who can answer now, or the first one whose account returns.
fn author<'a>(members: &'a [MemberRecord], progress: &DraftProgress) -> Result<&'a MemberRecord> {
    let usable = |m: &&MemberRecord| rt_team::staffing::enabled(m) && m.runtime != "orca-session";
    if let Some(seat) = &progress.author {
        return members
            .iter()
            .filter(usable)
            .find(|m| seat.matches(m))
            .context("起草成员已变化");
    }
    let skill = |m: &&MemberRecord| (rt_providers::profile(&m.runtime).skill[&TaskKind::Design] * 100.) as i32;
    let ready = members
        .iter()
        .filter(usable)
        .filter(|m| rt_team::staffing::ready(m))
        .max_by_key(skill);
    ready
        .or_else(|| {
            members
                .iter()
                .filter(usable)
                .min_by_key(|m| m.sleep_until.unwrap_or(i64::MAX))
        })
        .context("没有架构师")
}
/// Identity only. A reviewer whose account rests has still reviewed the draft.
pub fn still_independent(review: &Value, members: &[MemberRecord]) -> bool {
    [
        ("author", "authorModel", "authorProvider"),
        ("reviewer", "model", "reviewerProvider"),
    ]
    .iter()
    .all(|&(who, model, provider)| {
        members.iter().any(|m| {
            rt_team::staffing::enabled(m)
                && review[who] == m.who
                && review[model] == m.model
                && review[provider] == m.provider
        })
    })
}
use crate::draft_prompt::prompt;
pub use rt_plan::task_profile::sensitive;
pub struct Draft<'a> {
    pub calls: Calls<'a>,
    pub members: &'a [MemberRecord],
    pub path: &'a Path,
    pub goal: &'a str,
    pub room: &'a str,
}
impl Draft<'_> {
    async fn parse(&self, text: &str) -> Result<PlanGraphSpec> {
        let mut spec = serde_json::from_value(rt_providers::reply_parser::parse_reply(text)?)?;
        schema::validate(self.path, &mut spec, true)?;
        for check in spec.tasks.iter().flat_map(|t| &t.checks) {
            gates::syntax(&check.script, self.calls.cancel, &self.calls.configs).await?;
        }
        Ok(spec)
    }
    /// Returns the draft, and the limit that kept its review from happening.
    pub async fn generate(
        &self,
        auto: &mut Automation,
        progress: &mut DraftProgress,
        revision: Option<&Value>,
    ) -> Result<(PlanGraphSpec, Option<QuotaExhausted>)> {
        let author = author(self.members, progress)?;
        progress.author = Some(Seat::from(author));
        let requirement = revision
            .and_then(|v| v.get("change").or_else(|| v.get("userNote")))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if progress.prompt.is_empty() {
            progress.prompt = prompt(self.goal, revision);
        }
        loop {
            let text = match progress.unreviewed.take() {
                Some(text) => text,
                None => {
                    self.calls
                        .ask(author, self.path, progress.prompt.clone(), false, false)
                        .await?
                }
            };
            let spec = match self.parse(&text).await {
                Ok(spec) => spec,
                Err(err) => {
                    if progress.corrections == 2
                        || err.downcast_ref::<Failure>().is_some_and(|f| f.0 == Kind::Environment)
                    {
                        return Err(err);
                    }
                    progress.corrections += 1;
                    let msg = clean(&self.calls.configs, err.to_string());
                    auto.log.push(format!("草案校验：{msg}"));
                    progress
                        .prompt
                        .push_str(&format!("\n上一稿：{text}\n校验错误：{msg}，请修正后输出完整计划。"));
                    continue;
                }
            };
            let (spec, text) = self.resize(author, spec, text, progress, auto).await?;
            let warnings = rt_plan::granularity::warnings(&spec);
            for warning in &warnings {
                if !auto.log.contains(warning) {
                    auto.log.push(warning.clone());
                }
            }
            auto.draft_review = Value::Null;
            if !auto.authorized || !self.calls.app.state.automation(self.room)?.0 {
                return Ok((spec, None));
            }
            let Some(peer) = reviewer(self.members, author, progress, &self.calls.configs) else {
                auto.log.push("没有独立模型，需人工批准".into());
                return Ok((spec, None));
            };
            let query = format!(
                "独立审阅代码计划，禁止执行。检查任务范围、全部 checks、权限与验收。以 [OK]、[OK_WITH_NOTES] 或 [DISPUTE] 开头。目标：{}，补充要求：{requirement}\n粒度提示：{warnings:?}\n完整计划：{}",
                self.goal,
                serde_json::to_string(&spec)?
            );
            let answer = match self.calls.ask(peer, self.path, query, false, true).await {
                Ok(text) => text,
                Err(e) if e.is::<QuotaExhausted>() => {
                    auto.log.push(format!("{} 额度不足，等待审稿", peer.who));
                    progress.unreviewed = Some(text);
                    return Ok((spec, Some(e.downcast()?)));
                }
                Err(e) => {
                    auto.log.push(e.to_string());
                    return Ok((spec, None));
                }
            };
            let (tag, note) = verdict(&answer).context("审稿无效")?;
            let note = clean(&self.calls.configs, note.into());
            auto.draft_review = json!({"author":author.who,"authorModel":author.model,"authorProvider":author.provider,"reviewerProvider":peer.provider,"reviewer":peer.who,
                "model":peer.model,"verdict":tag.trim_matches(['[',']']),"notes":note,"sensitive":sensitive(&spec)});
            auto.log.push(format!("{} {tag} {note}", peer.who));
            if tag != "[DISPUTE]" || progress.objections == 2 || !self.calls.app.state.automation(self.room)?.0 {
                return Ok((spec, None));
            }
            progress.objections += 1;
            progress.prompt.push_str(&format!(
                "\n上一稿：{text}\n独立审稿意见：{note}，不扩大范围或降低验收标准，修正完整计划。"
            ));
        }
    }
}

impl Draft<'_> {
    async fn resize(
        &self,
        author: &MemberRecord,
        spec: PlanGraphSpec,
        text: String,
        progress: &mut DraftProgress,
        auto: &mut Automation,
    ) -> Result<(PlanGraphSpec, String)> {
        let reasons = rt_plan::granularity::resize_reasons(&spec);
        if progress.resized || progress.objections > 0 || reasons.is_empty() {
            return Ok((spec, text));
        }
        progress.resized = true;
        progress.fallback = Some(text);
        let query = format!(
            "{}\n原计划：{}\n{reasons:?}。只重拆一次，原样保留目标、约束、文件并集、负责人、输入范围、全部验收条件文字和原检查脚本，返回完整计划。",
            progress.prompt,
            progress.fallback.as_deref().unwrap_or_default()
        );
        let reply = self.calls.resize(author, self.path, query).await;
        if let Ok(raw) = reply
            && let Ok(resized) = self.parse(&raw).await
            && rt_plan::granularity::preserves(&spec, &resized)
        {
            progress.fallback = None;
            auto.log.push("已调整任务粒度".into());
            return Ok((resized, raw));
        }
        anyhow::ensure!(!self.calls.cancel.is_cancelled(), "计划已停止");
        self.calls.resting.lock().take();
        auto.log.push("重拆未通过，保留原草案".into());
        Ok((spec, progress.fallback.take().context("缺少原草案")?))
    }
}
