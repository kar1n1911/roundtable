use rt_infra::{Result, ensure};
use rt_protocol::*;
use rt_providers::{config::{company, Configs}, profile};
use std::collections::{BTreeMap, HashSet};
pub type Quotas = BTreeMap<String, QuotaReading>;
pub struct Selection {
    pub participants: Vec<String>,
    pub editor: String,
    pub rationale: String,
}
fn classify(text: &str) -> Option<TaskKind> {
    use TaskKind::*;
    let text = text.to_lowercase();
    [
        (Review, "审计|审查|评审|复核|风险|漏洞|缺陷|安全|反例|audit|review|risk|bug|security"),
        (Docs, "撰写|文档|翻译|摘要|润色|docs|draft|translate|rewrite|documentation"),
        (Implement, "实现|修复|重构|调试|编码|implement|fix|debug|refactor"),
        (Design, "架构|设计|方案|比较|design|architecture|compare"),
    ]
    .into_iter()
    .find(|(_, words)| words.split('|').any(|word| text.contains(word)))
    .map(|(kind, _)| kind)
}
pub fn classify_study_topic(question: &str, mode: WorkflowMode) -> (TaskKind, usize) {
    use TaskKind::*;
    match mode {
        WorkflowMode::Full => (Review, 3),
        WorkflowMode::Quick => (Docs, 2),
        WorkflowMode::Auto => match classify(question) {
            Some(Review) => {
                let broad = ["审计", "全面", "彻底", "audit"]
                    .iter()
                    .any(|word| question.to_lowercase().contains(word));
                (Review, if broad { 3 } else { 2 })
            }
            Some(Docs) => (Docs, 2),
            _ => (Design, 2),
        },
    }
}
pub fn fit_input_budget_kib(payload_bytes: usize, seat_count: usize, needs_workspace_reads: bool) -> usize {
    let need = payload_bytes.saturating_add(seat_count.saturating_mul(6144));
    [32, 64, 96]
        .into_iter()
        .find(|size| (!needs_workspace_reads || *size >= 64) && need <= size * 1024 * 4 / 5)
        .unwrap_or(96)
}
/// On the team, even while its account rests.
pub fn enabled(member: &MemberRecord) -> bool {
    !member.paused && !member.excluded && matches!(member.health, MemberHealth::Ok | MemberHealth::Cooldown)
}
pub fn ready(member: &MemberRecord) -> bool {
    !member.paused && !member.excluded && member.health == MemberHealth::Ok
}
pub fn choose_study_seats(
    candidates: &[MemberRecord],
    quotas: &Quotas,
    topic: (TaskKind, usize),
    required: &[String],
) -> Result<Selection> {
    choose_with_config(candidates, quotas, topic, required, &Configs::new())
}
pub fn choose_with_config(
    candidates: &[MemberRecord],
    quotas: &Quotas,
    topic: (TaskKind, usize),
    required: &[String],
    configs: &Configs,
) -> Result<Selection> {
    let (kind, target) = topic;
    let mut pool = vec![];
    for member in candidates.iter().filter(|member| ready(member) && member.runtime != "orca-session") {
        let base = profile(&member.runtime);
        let remaining = quotas.get(&member.who).map_or(50., |reading| reading.remaining_percent);
        let cost = base.cost[&kind] + base.cost[&TaskKind::Review];
        if remaining - cost >= 25. {
            pool.push((member, base.skill[&kind] * 10. + remaining / 20. - cost / 5.));
        }
    }
    pool.sort_by(|left, right| right.1.total_cmp(&left.1).then(left.0.who.cmp(&right.0.who)));
    let mut chosen: Vec<_> =
        pool.iter().map(|row| row.0).filter(|member| required.contains(&member.who)).collect();
    ensure!(chosen.len() == required.len(), "指定成员不可用或额度不足");
    let mut companies: HashSet<_> = chosen.iter().map(|seat| company(configs, &seat.runtime, &seat.model)).collect();
    for diverse in [true, false] {
        for &(seat, _) in &pool {
            if chosen.len() >= target.max(2) {
                break;
            }
            if chosen.iter().any(|peer| peer.who == seat.who) {
                continue;
            }
            let vendor = company(configs, &seat.runtime, &seat.model);
            if diverse && companies.contains(&vendor) {
                continue;
            }
            companies.insert(vendor);
            chosen.push(seat);
        }
    }
    ensure!(chosen.len() >= 2, "至少需要两位保留额度达到 25% 的成员");
    selection(chosen, kind, companies.len())
}
pub fn route_discussion_event(
    event: &BoardEvent,
    people: &[MemberRecord],
    tasks: &[BoardTask],
    history: &[BoardEvent],
) -> Vec<String> {
    let pool: Vec<_> = people.iter().filter(|member| ready(member) && member.who != event.who).collect();
    let text = event.body.to_lowercase();
    let named: Vec<_> = pool
        .iter()
        .filter(|peer| {
            let pattern = format!(r"@{}(?:$|[^a-z0-9_-])", regex::escape(&peer.who.to_lowercase()));
            regex::Regex::new(&pattern).unwrap().is_match(&text)
        })
        .map(|peer| peer.who.clone())
        .collect();
    if !named.is_empty() {
        return named;
    }
    if ["大家", "所有人", "全员", "各位", "@all", "everyone"].iter().any(|word| text.contains(word))
    {
        return pool.iter().map(|peer| peer.who.clone()).collect();
    }
    let available = |name: &str| pool.iter().any(|peer| peer.who == name);
    for task in tasks {
        if (event.task == Some(task.id)
            || regex::Regex::new(&format!(r"#{}(?:\D|$)", task.id)).unwrap().is_match(&text))
            && event.op != "submit"
            && let Some(owner) = &task.owner
            && available(owner)
        {
            return vec![owner.clone()];
        }
    }
    let topic = classify(&text);
    if event.op == "say"
        && (topic.is_none()
            || ["继续", "刚才", "上面", "你", "continue", "above"].iter().any(|word| text.contains(word)))
        && let Some(last) = history
            .iter()
            .rev()
            .find(|item| item.seq < event.seq && item.op == "say" && available(&item.who))
    {
        return vec![last.who.clone()];
    }
    best_for(pool, topic, &event.op)
}

fn selection(chosen: Vec<&MemberRecord>, kind: TaskKind, count: usize) -> Result<Selection> {
    let editor = chosen
        .iter()
        .max_by_key(|member| {
            (
                member.role == RoleId::Recorder,
                (profile(&member.runtime).skill[&TaskKind::Review] * 100.) as u32,
            )
        })
        .unwrap()
        .who
        .clone();
    let participants: Vec<_> = chosen.iter().map(|member| member.who.clone()).collect();
    let rationale = format!(
        "按{}能力和剩余额度选择 {}，覆盖 {} 家，由 {editor} 综合。",
        kind.label_zh(),
        participants.join("、"),
        count
    );
    Ok(Selection { participants, editor, rationale })
}

fn best_for(pool: Vec<&MemberRecord>, topic: Option<TaskKind>, op: &str) -> Vec<String> {
    let kind = match op {
        "submit" => TaskKind::Review,
        "task" => topic.unwrap_or(TaskKind::Implement),
        _ => topic.unwrap_or(TaskKind::Review),
    };
    pool.into_iter()
        .max_by_key(|member| {
            let specialist = matches!(
                (kind, member.role),
                (TaskKind::Review, RoleId::Auditor | RoleId::Reviewer | RoleId::Skeptic)
                    | (TaskKind::Design, RoleId::Architect | RoleId::Researcher)
                    | (TaskKind::Implement, RoleId::Engineer)
                    | (TaskKind::Docs, RoleId::Recorder)
            );
            (profile(&member.runtime).skill[&kind] * 100.) as i32 + 20 * i32::from(specialist)
        })
        .map(|member| member.who.clone())
        .into_iter()
        .collect()
}
