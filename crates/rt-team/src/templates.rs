use rt_infra::{Result, ensure, storage::valid_name};
use rt_protocol::*;
use serde::{Deserialize, Serialize};
#[derive(Serialize, Deserialize, Clone)]
pub struct Seat {
    pub who: String,
    pub role: RoleId,
    pub provider: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub effort: EffortMode,
    pub port: Option<u16>,
}
#[derive(Serialize, Deserialize)]
pub struct Preset {
    pub version: u32,
    pub name: String,
    pub members: Vec<Seat>,
}
impl Preset {
    pub fn parse(raw: &str) -> Result<Self> {
        let preset: Self = serde_json::from_str(raw)?;
        ensure!(
            preset.version == 1 && !preset.name.trim().is_empty() && !preset.members.is_empty(),
            "模板无效"
        );
        let mut names = std::collections::HashSet::new();
        for seat in &preset.members {
            ensure!(
                valid_name(&seat.who) && seat.who != DEFAULT_USER_NAME && names.insert(&seat.who),
                "成员重名或名称无效"
            );
        }
        Ok(preset)
    }
    pub fn conflicts(&self, peers: &[MemberRecord]) -> Vec<String> {
        self.members
            .iter()
            .filter(|seat| peers.iter().any(|peer| peer.who == seat.who))
            .map(|seat| seat.who.clone())
            .collect()
    }
    pub fn export(&self) -> Result<String> {
        Ok(serde_json::to_string_pretty(self)?)
    }
}
pub fn presets() -> Result<Vec<Preset>> {
    [
        include_str!("../../../templates/chatgpt.json"),
        include_str!("../../../templates/claude.json"),
        include_str!("../../../templates/codex.json"),
        include_str!("../../../templates/gemini.json"),
        include_str!("../../../templates/mixed.json"),
        include_str!("../../../templates/openai.json"),
        include_str!("../../../templates/seven-chatgpt.json"),
        include_str!("../../../templates/seven-claude.json"),
        include_str!("../../../templates/seven-cloud.json"),
        include_str!("../../../templates/seven-codex.json"),
        include_str!("../../../templates/seven-gemini.json"),
        include_str!("../../../templates/seven-hybrid.json"),
        include_str!("../../../templates/seven-openai.json"),
    ]
    .into_iter()
    .map(Preset::parse)
    .collect()
}
