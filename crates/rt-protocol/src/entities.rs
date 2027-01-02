use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::effort::EffortMode;
use crate::roles::RoleId;

/// Categories of engineering & research work used by deterministic staffing and quota costing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    Design,
    Implement,
    Docs,
    Review,
}

impl TaskKind {
    pub const ALL: [Self; 4] = [Self::Design, Self::Implement, Self::Docs, Self::Review];

    pub fn label_zh(self) -> &'static str {
        match self {
            Self::Design => "分析",
            Self::Implement => "实现",
            Self::Docs => "写作",
            Self::Review => "审查",
        }
    }
}

/// Three-tier workspace access permission enforced on native CLI invocations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspacePermission {
    #[default]
    Read,
    Workspace,
    Full,
}

/// Health status of a configured room member.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemberHealth {
    #[default]
    Ok,
    Cooldown,
    Failed,
    Confirm,
}

/// Persistent configuration and live status of a seat inside a room.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberRecord {
    pub room: String,
    pub who: String,
    pub provider: String,
    pub runtime: String,
    pub role: RoleId,
    pub model: String,
    #[serde(default)]
    pub effort: EffortMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub excluded: bool,
    #[serde(default)]
    pub health: MemberHealth,
    #[serde(default)]
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sleep_until: Option<i64>,
    #[serde(default)]
    pub credit: u32,
    #[serde(default)]
    pub cursor: i64,
}

/// Single event entry on a room's shared discussion and task timeline.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardEvent {
    pub seq: i64,
    pub who: String,
    pub op: String,
    pub body: String,
    pub task: Option<i64>,
    pub at: String,
}

/// Lightweight task tracked on the room's discussion task board.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardTask {
    pub id: i64,
    pub title: String,
    pub state: String,
    pub owner: Option<String>,
    pub result: Option<String>,
}

/// Lifecycle stages of an independent blind peer-review study.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StudyPhase {
    Answer,
    Review,
    Verify,
    Summary,
    Done,
    Cancelled,
}

impl StudyPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Answer => "answer",
            Self::Review => "review",
            Self::Verify => "verify",
            Self::Summary => "summary",
            Self::Done => "done",
            Self::Cancelled => "cancelled",
        }
    }

    pub fn is_active(self) -> bool {
        !matches!(self, Self::Done | Self::Cancelled)
    }
}

/// Depth mode of a research workflow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowMode {
    /// Answer -> Summary (skips peer review).
    Quick,
    /// Answer -> Review -> Verify (only on `[DISPUTE]`) -> Summary.
    #[default]
    Auto,
    /// Answer -> Review -> Mandatory Verify -> Summary.
    Full,
}

/// Lineage reference when starting a follow-up study from an already published stage.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContinuationSource {
    pub round: String,
    pub phase: String,
    pub kind: ContinuationKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContinuationKind {
    Ask,
    Experiment,
    Review,
    Revise,
}

/// Reusable research workflow template.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowTemplate {
    pub id: String,
    pub builtin: bool,
    pub name: String,
    pub brief: String,
    pub requirement: String,
    pub min_files: usize,
    pub mode: WorkflowMode,
    pub output: String,
    pub participants: Vec<String>,
    pub budget: usize,
    pub recover: bool,
}

/// Extracted plain-text material attached to a research round.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudyMaterial {
    pub name: String,
    pub text: String,
    pub clipped: bool,
}

/// Published document inside a completed research stage.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedDocument {
    pub label: String,
    pub who: String,
    pub body: String,
}

/// Executable contract check attached to a plan task (`new` fails before & passes after; `keep` passes both).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContractCheck {
    pub name: String,
    pub expect: CheckExpectation,
    pub script: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckExpectation {
    New,
    Keep,
}

/// Single unit of work in an approved implementation plan DAG.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTaskSpec {
    pub id: String,
    pub title: String,
    pub acceptance: String,
    #[serde(default)]
    pub owner: String,
    #[serde(default)]
    pub inputs: Vec<String>,
    pub files: Vec<String>,
    #[serde(default)]
    pub deps: Vec<String>,
    #[serde(default)]
    pub checks: Vec<ContractCheck>,
}

/// Validated, immutable plan specification approved by the human operator.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanGraphSpec {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub repair_baseline: bool,
    pub goal: String,
    #[serde(default)]
    pub constraints: String,
    #[serde(default)]
    pub coordinator: String,
    pub tasks: Vec<PlanTaskSpec>,
}

/// Remaining quota percentage and reset timestamp for a provider account window.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaReading {
    pub remaining_percent: f64,
    pub reset_at_ms: Option<i64>,
}

/// Summary snapshot of a room returned to any frontend host.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomSnapshot {
    pub room: String,
    pub online: bool,
    pub permission: WorkspacePermission,
    pub project: Option<ProjectRef>,
    pub peers: Vec<MemberRecord>,
    pub events: Vec<BoardEvent>,
    pub tasks: Vec<BoardTask>,
    pub cursor: i64,
    #[serde(default)]
    pub active_study_phase: Option<StudyPhase>,
    #[serde(default)]
    pub metadata: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    pub name: String,
    pub path: String,
}
