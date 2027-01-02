use serde::{Deserialize, Serialize};

use crate::effort::EffortMode;
use crate::entities::{ContinuationSource, StudyMaterial, WorkflowTemplate, WorkspacePermission};
use crate::roles::RoleId;

/// Discriminated union replacing the legacy 30-field untyped `room` request bag.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "domain", content = "payload", rename_all = "snake_case")]
#[allow(clippy::large_enum_variant, reason = "Keep the public command constructors unboxed for all hosts")]
pub enum StudioCommand {
    Discussion(DiscussionCommand),
    Research(ResearchCommand),
    Plan(PlanCommand),
    Member(MemberCommand),
    Workspace(WorkspaceCommand),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum DiscussionCommand {
    Read {
        room: String,
        #[serde(default)]
        after: i64,
    },
    Say {
        room: String,
        body: String,
    },
    CreateTask {
        room: String,
        title: String,
    },
    TransitionTask {
        room: String,
        task_id: i64,
        op: TaskBoardOp,
        #[serde(default)]
        body: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskBoardOp {
    Claim,
    Release,
    Reclaim,
    Submit,
    Approve,
    Reject,
    Close,
}

impl TaskBoardOp {
    pub fn as_db_op(self) -> &'static str {
        match self {
            Self::Claim => "claim",
            Self::Release => "release",
            Self::Reclaim => "reclaim",
            Self::Submit => "submit",
            Self::Approve => "approve",
            Self::Reject => "reject",
            Self::Close => "close",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
#[allow(clippy::large_enum_variant, reason = "Keep the public command constructors unboxed for all hosts")]
pub enum ResearchCommand {
    Start {
        room: String,
        question: String,
        #[serde(default)]
        participants: Vec<String>,
        #[serde(default)]
        materials: Vec<StudyMaterial>,
        #[serde(default)]
        workflow: Option<WorkflowTemplate>,
        #[serde(default)]
        continuation: Option<ContinuationSource>,
        #[serde(default)]
        budget_kib: Option<usize>,
        #[serde(default = "default_true")]
        recover: bool,
    },
    RetrySeat {
        room: String,
        round: String,
        member: String,
    },
    SkipSeat {
        room: String,
        round: String,
        member: String,
    },
    Cancel {
        room: String,
        round: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum PlanCommand {
    GenerateDraft {
        #[serde(default)]
        auto: bool,
        room: String,
        repo: String,
        goal: String,
        test_runner: String,
    },
    ReviseDraft {
        #[serde(default)]
        auto: bool,
        room: String,
        repo: String,
        change: String,
    },
    Approve {
        #[serde(default)]
        auto: bool,
        room: String,
        repo: String,
        version: u32,
        spec_hash: String,
    },
    DecideBlockedTask {
        #[serde(default)]
        auto: bool,
        room: String,
        task_id: String,
        choice: PlanTaskDecision,
        #[serde(default)]
        note: String,
    },
    Stop {
        room: String,
    },
    FastForwardMerge {
        room: String,
        version: u32,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanTaskDecision {
    Retry,
    Drop,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum MemberCommand {
    AutoFormTeam {
        room: String,
    },
    Add {
        room: String,
        who: String,
        #[serde(alias = "runtime")]
        provider: String,
        role: RoleId,
        model: String,
        #[serde(default)]
        effort: EffortMode,
        port: Option<u16>,
    },
    SetPaused {
        room: String,
        who: String,
        paused: bool,
    },
    Remove {
        room: String,
        who: String,
    },
    ChangeEffort {
        room: String,
        who: String,
        effort: EffortMode,
    },
    ClearNotes {
        room: String,
        who: String,
    },
    ImportPreset {
        room: String,
        preset_json: String,
        activate_only_imported: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum WorkspaceCommand {
    OpenDirectory {
        path: String,
        create_mode: DirectoryOpenMode,
    },
    SwitchRoom {
        room: String,
    },
    SetAutoMode {
        room: String,
        enabled: Option<bool>,
        #[serde(alias = "allowAutoApprove")]
        allow_auto_approve: Option<bool>,
        /// Applies to all rooms, like `allow_auto_approve`.
        #[serde(default, alias = "autoResumeQuota", skip_serializing_if = "Option::is_none")]
        auto_resume_quota: Option<bool>,
    },
    SetPermission {
        room: String,
        permission: WorkspacePermission,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DirectoryOpenMode {
    Existing,
    CreateEmptyFolder,
    InitGitRepo,
}

const fn default_true() -> bool {
    true
}
