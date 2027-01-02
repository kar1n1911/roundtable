use crate::crd::*;
use anyhow::{Context, Result, ensure};

/// Seats of one runtime share a company. A role gives each its own angle, not a false affiliation.
const ROLES: [(&str, &str); 3] = [
    (
        "architect",
        "architect: favour clear boundaries, contracts and long-term structure",
    ),
    (
        "skeptic",
        "skeptic: look for hidden cost, failure modes and simpler alternatives",
    ),
    (
        "systems",
        "systems: focus on data, concurrency, compatibility and operations",
    ),
];

use rt_providers::config::default_model;

/// Accepts `claude`, `claude-skeptic` and `claude:skeptic`.
fn seat(id: &str, configs: &rt_providers::config::Configs) -> Result<PeerNode> {
    let id = id.trim();
    let (runtime, alias) = id.split_once(':').map_or((id, None), |(r, a)| (r, Some(a)));
    if let Some(cfg) = configs.get(runtime).filter(|cfg| cfg.custom) {
        let role = alias.unwrap_or("analyst");
        ensure!(
            !role.is_empty() && role.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_')),
            "无效角色"
        );
        let role = ROLES.iter().find(|r| r.0 == role).map_or(role, |r| r.1);
        return Ok(PeerNode::new(
            "PeerNode",
            &id.replace(':', "-"),
            PeerNodeSpec {
                runtime: runtime.into(),
                model: cfg.model(runtime),
                company: cfg.company.clone().unwrap_or_default(),
                role: role.into(),
            },
            PeerNodeStatus {
                state: "Ready".into(),
                ..Default::default()
            },
        ));
    }
    let id = id.trim().replace(':', "-");
    let (runtime, alias) = id
        .split_once('-')
        .map_or((id.as_str(), None), |(runtime, alias)| (runtime, Some(alias)));
    let (company, role) = match runtime {
        "claude" => ("anthropic", "架构"),
        "codex" => ("openai", "工程"),
        "agy" => ("google", "分析"),
        _ => anyhow::bail!("不支持的节点 {id}"),
    };
    let role = match alias {
        Some(alias) => {
            ROLES
                .iter()
                .find(|(name, _)| *name == alias)
                .with_context(|| format!("不支持的角色 {alias}"))?
                .1
        }
        None => role,
    };
    Ok(PeerNode::new(
        "PeerNode",
        &id,
        PeerNodeSpec {
            runtime: runtime.into(),
            company: company.into(),
            model: default_model(runtime).into(),
            role: role.into(),
        },
        PeerNodeStatus {
            state: "Ready".into(),
            ..Default::default()
        },
    ))
}

pub(crate) fn nodes(ids: Vec<String>, configs: &rt_providers::config::Configs) -> Result<Vec<PeerNode>> {
    ensure!(!ids.is_empty(), "至少选择一个节点");
    let mut nodes = Vec::<PeerNode>::new();
    for id in ids {
        let node = seat(&id, configs)?;
        ensure!(!nodes.iter().any(|n| n.meta.name == node.meta.name), "节点重复");
        nodes.push(node);
    }
    Ok(nodes)
}

/// A ready peer that may judge the author's work. While another company is healthy only that
/// company qualifies, even if it is busy now or its quota has to return first. Otherwise any seat
/// except the author's does.
pub(crate) fn reviewer(
    nodes: &[PeerNode],
    author: &str,
    company: &str,
    load: &crate::balance::Load,
) -> Option<usize> {
    let other_company = nodes
        .iter()
        .any(|n| n.status.state != "Degraded" && n.spec.company != company);
    let start = nodes.iter().position(|n| n.meta.name == author).map_or(0, |i| i + 1);
    (0..nodes.len())
        .filter(|&j| {
            let n = &nodes[j];
            n.status.state == "Ready" && n.meta.name != author && (!other_company || n.spec.company != company)
        })
        .min_by_key(|&j| {
            (
                nodes[j].status.last_error.is_some(),
                load.at(j),
                (j + nodes.len() - start) % nodes.len(),
            )
        })
}
