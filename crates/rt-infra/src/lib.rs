pub mod data_dir;
pub mod documents;
pub mod git;
pub mod platform;
pub mod process;
pub mod storage;
pub mod workspace;
pub use anyhow::{Context, Error, Result, bail, ensure};
pub use storage::{RoomsRepo, StateRepo};
