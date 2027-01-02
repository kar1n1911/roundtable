//! Layer 0 (`rt-protocol`): Zero-I/O domain entities, role definitions,
//! reasoning effort rules, and strongly typed RPC commands shared across all layers.

pub mod effort;
pub mod entities;
pub mod quota;
pub mod roles;
pub mod rpc;

pub use effort::{EffortMode, EffortTier, auto_effort_for_stage, resolve_closest_tier};
pub use entities::*;
pub use quota::*;
pub use roles::{RoleId, build_member_instructions, role_display_name, role_system_prompt};
pub use rpc::*;

/// Canonical display name for the local human operator in room timelines.
pub const DEFAULT_USER_NAME: &str = "用户";
