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

pub(crate) fn default_model(runtime: &str) -> &'static str {
    match runtime {
        "claude" => "claude-opus-5-6",
        "codex" => "gpt-6.3-astra",
        _ => "",
    }
}

/// Accepts `claude`, `claude-skeptic` and `claude:skeptic`.
fn seat(id: &str) -> Result<PeerNode> {
    let id = id.trim().replace(':', "-");
    let (runtime, alias) = id
        .split_once('-')
        .map_or((id.as_str(), None), |(runtime, alias)| {
            (runtime, Some(alias))
        });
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

pub(crate) fn nodes(ids: Vec<String>) -> Result<Vec<PeerNode>> {
    ensure!(!ids.is_empty(), "至少选择一个节点");
    let mut nodes = Vec::<PeerNode>::new();
    for id in ids {
        let node = seat(&id)?;
        ensure!(
            !nodes.iter().any(|n| n.meta.name == node.meta.name),
            "节点重复"
        );
        nodes.push(node);
    }
    Ok(nodes)
}

/// A ready peer that may judge the author's work. While another company is healthy only that
/// company qualifies, even if it is busy now. Otherwise any seat except the author's does.
pub(crate) fn reviewer(
    nodes: &[PeerNode],
    author: &str,
    company: &str,
    start: usize,
) -> Option<usize> {
    let other_company = nodes
        .iter()
        .any(|n| n.status.state != "Degraded" && n.spec.company != company);
    (0..nodes.len())
        .map(|k| (start + k) % nodes.len())
        .find(|&j| {
            let n = &nodes[j];
            n.status.state == "Ready"
                && if other_company {
                    n.spec.company != company
                } else {
                    n.meta.name != author
                }
        })
}
