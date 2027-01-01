mod control;
mod drafting;
mod config;
mod discussion;
mod execution;
pub mod http_rpc;
pub mod mcp_stdio;
mod plans;
mod plan_recovery;
mod rpc;
pub mod service;
mod studies;
mod tools;
pub use rt_team::templates::presets;
pub use service::{AppService, ServerEvent};
#[cfg(test)]
mod tests;
