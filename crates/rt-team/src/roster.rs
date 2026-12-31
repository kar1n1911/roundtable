use crate::templates::{Preset, Seat};
use rt_infra::{Context, Result, ensure, storage::valid_name};
use rt_protocol::*;
use rt_providers::{ProviderMetadata, ProviderRegistry};
pub fn add(
    room: &str,
    peers: &mut Vec<MemberRecord>,
    seat: Seat,
    registry: &ProviderRegistry,
) -> Result<()> {
    ensure!(
        valid_name(&seat.who)
            && seat.who != DEFAULT_USER_NAME
            && !peers.iter().any(|peer| peer.who == seat.who),
        "名称无效或重复"
    );
    let runtime = registry.get(&seat.provider).context("未知供应商")?.metadata().id;
    peers.push(MemberRecord {
        room: room.into(),
        who: seat.who,
        role: seat.role,
        provider: seat.provider,
        runtime,
        effort: seat.effort,
        model: seat.model,
        port: seat.port,
        paused: false,
        excluded: false,
        session: None,
        reason: None,
        sleep_until: None,
        credit: 0,
        cursor: 0,
        state: "idle".into(),
        health: MemberHealth::Ok,
    });
    Ok(())
}
pub fn auto_team(
    room: &str,
    peers: &mut Vec<MemberRecord>,
    found: &[ProviderMetadata],
    registry: &ProviderRegistry,
) -> Result<()> {
    for provider in found {
        let config = registry.get(&provider.id).context("未知供应商")?.config()?;
        if !config.enabled { continue; }
        if provider.id == "orca-session" || peers.iter().any(|peer| peer.runtime == provider.id) {
            continue;
        }
        if provider.id == "chatgpt" && found.iter().any(|item| item.id == "codex") {
            continue;
        }
        let mut name = provider.id.clone();
        while peers.iter().any(|peer| peer.who == name) {
            name.push('_');
        }
        let seat = Seat {
            who: name,
            role: provider.default_role,
            provider: provider.id.clone(),
            model: config.model(&provider.id),
            effort: provider.default_effort,
            port: None,
        };
        add(room, peers, seat, registry)?;
    }
    if peers.len() == 1 && peers[0].runtime != "local"
        && found.iter().any(|item| item.id == peers[0].runtime) {
        let mut reviewer = peers[0].clone();
        reviewer.who = format!("{}-审查", reviewer.runtime);
        reviewer.role = RoleId::Auditor;
        reviewer.session = None;
        if reviewer.who != peers[0].who {
            peers.push(reviewer);
        }
    }
    ensure!(!peers.is_empty(), "没有可用模型");
    Ok(())
}
pub async fn apply(
    room: &str,
    peers: &mut Vec<MemberRecord>,
    command: MemberCommand,
    registry: &ProviderRegistry,
) -> Result<()> {
    let found = if matches!(command, MemberCommand::AutoFormTeam { .. }) {
        registry.discover().await
    } else {
        Vec::new()
    };
    apply_discovered(room, peers, command, registry, &found)
}

/// Commit against the latest roster without awaiting any provider while the room is locked.
pub fn apply_discovered(
    room: &str,
    peers: &mut Vec<MemberRecord>,
    command: MemberCommand,
    registry: &ProviderRegistry,
    found: &[ProviderMetadata],
) -> Result<()> {
    use MemberCommand::*;
    let member = |name: &str| peers.iter().position(|peer| peer.who == name).context("找不到成员");
    match command {
        AutoFormTeam { .. } => auto_team(room, peers, found, registry)?,
        Add { who, provider, role, model, effort, port, .. } => {
            add(room, peers, Seat { who, provider, role, model, effort, port }, registry)?
        }
        SetPaused { who, paused, .. } => {
            let index = member(&who)?;
            peers[index].paused = paused;
        }
        Remove { who, .. } => {
            peers.remove(member(&who)?);
        }
        ChangeEffort { who, effort, .. } => {
            let index = member(&who)?;
            peers[index].effort = effort;
        }
        ClearNotes { who, .. } => {
            let index = member(&who)?;
            let peer = &mut peers[index];
            peer.reason = None;
            peer.session = None;
        }
        ImportPreset { preset_json, activate_only_imported, .. } => {
            import(room, peers, &preset_json, activate_only_imported, registry)?;
        }
    }
    Ok(())
}

fn import(
    room: &str,
    peers: &mut Vec<MemberRecord>,
    preset_json: &str,
    activate_only_imported: bool,
    registry: &ProviderRegistry,
) -> Result<()> {
    let preset = Preset::parse(preset_json)?;
    ensure!(preset.conflicts(peers).is_empty(), "成员重名");
    let mut updated = peers.clone();
    if activate_only_imported {
        for peer in &mut updated {
            peer.paused = true;
        }
    }
    for seat in preset.members {
        add(room, &mut updated, seat, registry)?;
    }
    *peers = updated;
    Ok(())
}
