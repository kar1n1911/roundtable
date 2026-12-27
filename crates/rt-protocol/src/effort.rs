use serde::{Deserialize, Serialize};

/// Concrete reasoning effort tiers supported across model runtimes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EffortTier {
    Low,
    Medium,
    High,
    XHigh,
    Max,
    Ultra,
    Persistent,
}

impl EffortTier {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::XHigh => "xhigh",
            Self::Max => "max",
            Self::Ultra => "ultra",
            Self::Persistent => "persistent",
        }
    }

    pub fn is_manual_only(self) -> bool {
        matches!(self, Self::XHigh | Self::Max | Self::Ultra | Self::Persistent)
    }

    fn auto_rank(self) -> Option<i32> {
        match self {
            Self::Low => Some(0),
            Self::Medium => Some(1),
            Self::High => Some(2),
            _ => None,
        }
    }
}

/// Configured reasoning effort policy for a room seat.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EffortMode {
    /// Automatically picks Low / Medium / High depending on workflow stage.
    #[default]
    Auto,
    /// Omits effort parameter and defers to provider default.
    Default,
    /// Pins a specific tier.
    Fixed(EffortTier),
}

/// Stages that drive automatic reasoning effort selection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkloadStage {
    Discussion,
    Implementation,
    Consultation,
    ResearchSummary,
    Planning,
    BlindAnswer,
    PeerReview,
    DisputeVerify,
    Rework,
}

/// Automatic mode only selects among Low, Medium, and High; higher tiers require explicit pinning.
pub fn auto_effort_for_stage(stage: WorkloadStage) -> EffortTier {
    match stage {
        WorkloadStage::Discussion => EffortTier::Low,
        WorkloadStage::Implementation
        | WorkloadStage::Consultation
        | WorkloadStage::ResearchSummary => EffortTier::Medium,
        WorkloadStage::Planning
        | WorkloadStage::BlindAnswer
        | WorkloadStage::PeerReview
        | WorkloadStage::DisputeVerify
        | WorkloadStage::Rework => EffortTier::High,
    }
}

/// Picks the closest supported auto tier (`Low` / `Medium` / `High`), preferring the lower tier on ties.
pub fn resolve_closest_tier(target: EffortTier, supported: &[EffortTier]) -> Option<EffortTier> {
    if supported.contains(&target) {
        return Some(target);
    }
    let target_rank = target.auto_rank()?;
    supported
        .iter()
        .copied()
        .filter_map(|tier| tier.auto_rank().map(|rank| (tier, (rank - target_rank).abs(), rank)))
        .min_by_key(|&(_, distance, rank)| (distance, rank))
        .map(|(tier, _, _)| tier)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stage_effort_mapping_matches_roundtable_rules() {
        assert_eq!(auto_effort_for_stage(WorkloadStage::Discussion), EffortTier::Low);
        assert_eq!(auto_effort_for_stage(WorkloadStage::Implementation), EffortTier::Medium);
        assert_eq!(auto_effort_for_stage(WorkloadStage::ResearchSummary), EffortTier::Medium);
        assert_eq!(auto_effort_for_stage(WorkloadStage::BlindAnswer), EffortTier::High);
        assert_eq!(auto_effort_for_stage(WorkloadStage::PeerReview), EffortTier::High);
    }

    #[test]
    fn closest_tier_prefers_lower_on_tie_and_ignores_manual_tiers() {
        let supported = [EffortTier::Low, EffortTier::High, EffortTier::Max];
        assert_eq!(
            resolve_closest_tier(EffortTier::Medium, &supported),
            Some(EffortTier::Low)
        );
    }
}
