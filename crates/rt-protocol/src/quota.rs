//! Quota cooldowns of provider accounts and the work that waits for them.

use serde::{Deserialize, Serialize};

/// The limit that ran out. `Billing` needs a payment, so time alone never restores it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuotaWindow {
    FiveHour,
    Weekly,
    Billing,
    #[default]
    #[serde(other)]
    Unknown,
}

/// Where the reset time came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuotaSource {
    Header,
    Structured,
    Message,
    /// A usage report requested after the failure.
    Usage,
    #[default]
    #[serde(other)]
    Unknown,
}

/// What a failed call revealed about the limit of its account.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct QuotaLimit {
    pub window: QuotaWindow,
    pub reset_at_ms: Option<i64>,
    pub source: QuotaSource,
    pub billing: bool,
}

/// An account that has to rest. Seats with the same key share it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountCooldown {
    /// Provider id and quota pool, such as `claude/*` or `agy/gemini`. Never a credential.
    pub key: String,
    pub provider: String,
    #[serde(flatten)]
    pub limit: QuotaLimit,
    /// Time of the next attempt. Without a known reset this is a backoff, not a promise.
    pub sleep_until_ms: i64,
    /// Failures in a row without a known reset time.
    #[serde(default)]
    pub strikes: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WaitKind {
    Draft,
    Plan,
    Study,
    Converge,
}

impl WaitKind {
    pub const ALL: [Self; 4] = [Self::Draft, Self::Plan, Self::Study, Self::Converge];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Plan => "plan",
            Self::Study => "study",
            Self::Converge => "converge",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WaitState {
    #[default]
    Waiting,
    Resuming,
    NeedsUser,
}

/// Interrupted work of a room. Checkpoint paths and unpublished text stay out of this record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWait {
    pub id: String,
    pub room: String,
    pub kind: WaitKind,
    /// Plan version, study round or run id.
    pub target: String,
    #[serde(default)]
    pub stage: String,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub who: String,
    pub quota_key: String,
    #[serde(flatten)]
    pub limit: QuotaLimit,
    /// Absent when only the user can go on.
    #[serde(default)]
    pub resume_at_ms: Option<i64>,
    #[serde(default)]
    pub state: WaitState,
    #[serde(default)]
    pub reason: String,
    /// Names of the results that were kept, translated by the hosts.
    #[serde(default)]
    pub kept: Vec<String>,
    /// Waits in a row without progress.
    #[serde(default)]
    pub waits: u32,
    #[serde(default)]
    pub first_wait_ms: i64,
}

/// Result of `quota.status`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaStatus {
    pub accounts: Vec<AccountCooldown>,
    pub auto_resume_quota: bool,
}

/// Parameters of `quota.resume` and `quota.stop`. MCP tools must not offer them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWaitRequest {
    pub room: String,
    pub wait_id: String,
}

/// Parameters of `quota.replace`, which hands the waiting work to another member.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaReplaceRequest {
    pub room: String,
    pub wait_id: String,
    pub member: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{StudioCommand, WorkspaceCommand};
    use serde_json::json;

    #[test]
    fn sparse_and_newer_records_still_load() {
        let wait: QuotaWait = serde_json::from_value(json!({
            "id":"w","room":"main","kind":"plan","target":"3","quotaKey":"codex/*","window":"monthly"
        }))
        .unwrap();
        assert_eq!(wait.limit, QuotaLimit::default());
        assert_eq!(wait.state, WaitState::Waiting);
        let saved = serde_json::to_value(&wait).unwrap();
        assert_eq!(saved["window"], "unknown");
        assert_eq!(serde_json::from_value::<QuotaWait>(saved).unwrap(), wait);
    }

    #[test]
    fn resume_setting_is_optional() {
        let parse = |payload| {
            let command = json!({"domain":"workspace","payload":payload});
            match serde_json::from_value(command).unwrap() {
                StudioCommand::Workspace(WorkspaceCommand::SetAutoMode {
                    auto_resume_quota, ..
                }) => auto_resume_quota,
                _ => unreachable!(),
            }
        };
        assert_eq!(
            parse(json!({"action":"set_auto_mode","room":"main","enabled":true})),
            None
        );
        for key in ["autoResumeQuota", "auto_resume_quota"] {
            let payload = json!({"action":"set_auto_mode","room":"main",key:false});
            assert_eq!(parse(payload), Some(false));
        }
    }
}
