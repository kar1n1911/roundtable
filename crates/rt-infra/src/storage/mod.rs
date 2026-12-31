mod reports;
mod rooms_repo;
mod state_repo;
pub use reports::*;
pub use rooms_repo::*;
use rusqlite::Connection;
pub use state_repo::*;
use std::path::Path;
fn open(dir: &Path, name: &str) -> crate::Result<Connection> {
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.recursive(true).create(dir)?;
    let connection = Connection::open(dir.join(name))?;
    connection.execute_batch(
        "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-8000;",
    )?;
    Ok(connection)
}
pub fn valid_name(name: &str) -> bool {
    (1..=48).contains(&name.chars().count())
        && name.chars().all(|letter| letter.is_alphanumeric() || matches!(letter, '_' | '-'))
}
#[cfg(test)]
mod tests;
