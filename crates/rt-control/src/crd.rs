use crate::resource::ApiResource;
use serde::{Deserialize, Serialize};
pub type Charter = ApiResource<CharterSpec, CharterStatus>;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CharterSpec {
    #[serde(default = "default_charter_kind")]
    pub kind: String,
    pub title: String,
    pub goal: String,
    pub cwd: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CharterStatus {
    pub phase: String,
    pub observed_generation: u64,
    pub started_at: String,
    pub finished_at: Option<String>,
}
pub type PeerNode = ApiResource<PeerNodeSpec, PeerNodeStatus>;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PeerNodeSpec {
    pub runtime: String,
    pub model: String,
    pub company: String,
    pub role: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PeerNodeStatus {
    pub state: String,
    pub active_lease: Option<String>,
    pub completed_calls: u32,
    pub last_error: Option<String>,
}
pub type Proposal = ApiResource<ProposalSpec, ProposalStatus>;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProposalSpec {
    pub peer: String,
    pub company: String,
    pub model: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProposalStatus {
    pub phase: String,
    pub thesis: String,
    pub proposed_tasks: Vec<String>,
    pub raw_markdown: String,
    pub duration_ms: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PeerCritique {
    pub reviewer: String,
    pub reviewer_company: String,
    pub target_peer: String,
    pub verdict: String,
    pub agreements: Vec<String>,
    pub disputes: Vec<String>,
    pub raw_text: String,
    pub duration_ms: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DisputeResolution {
    pub topic: String,
    pub positions: String,
    pub resolution: String,
}
pub type Rfc = ApiResource<RfcSpec, RfcStatus>;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RfcSpec {
    pub synthesizer_capable: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RfcStatus {
    pub phase: String,
    pub critiques: Vec<PeerCritique>,
    pub agreements: Vec<String>,
    pub disputes_resolved: Vec<DisputeResolution>,
    pub shared_contract: String,
    pub synthesized_by: String,
    pub duration_ms: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PeerConsult {
    pub from_peer: String,
    pub to_peer: String,
    pub to_work_item: String,
    pub question: String,
    pub reply: String,
    pub duration_ms: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkReview {
    pub reviewer: String,
    pub reviewer_company: String,
    pub verdict: String,
    pub critique: String,
    pub duration_ms: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkAttempt {
    pub attempt: u32,
    pub worker: String,
    pub worker_company: String,
    pub output_markdown: String,
    pub duration_ms: u64,
    pub review: Option<WorkReview>,
}
pub type WorkItem = ApiResource<WorkItemSpec, WorkItemStatus>;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemSpec {
    pub title: String,
    pub scope: String,
    pub deps: Vec<String>,
    pub contract: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemStatus {
    pub phase: String,
    pub claimed_by: Option<String>,
    pub reviewer: Option<String>,
    pub consults: Vec<PeerConsult>,
    pub attempts: Vec<WorkAttempt>,
    pub final_markdown: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SectionLineage {
    pub heading: String,
    pub source_work_items: Vec<String>,
    pub verified_by: Vec<String>,
    pub resolved_disputes: Vec<String>,
}
pub type Delivery = ApiResource<DeliverySpec, DeliveryStatus>;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeliverySpec {
    pub unify_format: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryStatus {
    pub phase: String,
    pub unified_by: String,
    pub executive_summary: String,
    pub unified_markdown: String,
    pub lineage: Vec<SectionLineage>,
    pub duration_ms: u64,
    /// Seats that missed at least one step because their quota ran out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub absent_seats: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ControlEvent {
    pub seq: u64,
    pub at: String,
    pub level: String,
    pub reason: String,
    pub kind: String,
    pub object: String,
    pub message: String,
}
/// A run that stands still until a quota returns. It keeps its phase and is not `running`. The time of
/// the next attempt can change, so it is only in the wait record with the same id.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct RunWaiting {
    pub wait_id: String,
    pub who: String,
    pub stage: String,
    pub since: String,
    pub reset_at_ms: Option<i64>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RunSummary {
    pub run_id: String,
    pub title: String,
    pub phase: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting: Option<RunWaiting>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RunSnapshot {
    #[serde(default)]
    pub explanations: Vec<StageExplanation>,
    #[serde(default)]
    pub parent_run_id: Option<String>,
    #[serde(default)]
    pub revised_target: Option<String>,
    pub run_id: String,
    pub running: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting: Option<RunWaiting>,
    pub charter: Charter,
    pub nodes: Vec<PeerNode>,
    pub proposals: Vec<Proposal>,
    pub rfc: Rfc,
    pub work_items: Vec<WorkItem>,
    pub delivery: Delivery,
    pub events: Vec<ControlEvent>,
}

fn default_charter_kind() -> String {
    "goal".into()
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StageExplanation {
    pub id: String,
    pub target_kind: String,
    pub target_id: String,
    pub question: String,
    pub answer_markdown: String,
    pub answered_by: String,
    pub company: String,
    pub duration_ms: u64,
    pub at: String,
}
