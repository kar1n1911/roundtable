use crate::diagnostics::{ProviderStatus, statuses};
use rt_infra::Result;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock},
    time::{Duration, Instant, SystemTime},
};

const TTL: Duration = Duration::from_secs(12);
type Stamp = [Option<(SystemTime, u64)>; 2];
struct Cached {
    at: Instant,
    stamp: Stamp,
    rows: Vec<ProviderStatus>,
}
type Slot = Arc<tokio::sync::Mutex<Option<Cached>>>;
static SLOTS: LazyLock<parking_lot::Mutex<HashMap<PathBuf, Slot>>> =
    LazyLock::new(Default::default);

fn stamp(dir: &Path) -> Stamp {
    ["providers.local.json", "oauth/session.json"].map(|file| {
        let metadata = dir.join(file).metadata().ok()?;
        Some((metadata.modified().ok()?, metadata.len()))
    })
}

pub(crate) fn invalidate(dir: &Path) {
    SLOTS.lock().remove(dir);
}

pub async fn statuses_cached(dir: &Path, force: bool) -> Result<Vec<ProviderStatus>> {
    let requested = Instant::now();
    let slot = {
        let mut slots = SLOTS.lock();
        slots.retain(|_, slot| {
            Arc::strong_count(slot) > 1
                || slot
                    .try_lock()
                    .is_ok_and(|cached| cached.as_ref().is_some_and(|c| c.at.elapsed() < TTL))
        });
        slots.entry(dir.to_owned()).or_default().clone()
    };
    // Only callers probing this directory wait. Overlapping forced polls share the same probe.
    let mut cached = slot.lock().await;
    let before = stamp(dir);
    if let Some(hit) = &*cached
        && hit.stamp == before
        && hit.at.elapsed() < TTL
        && (!force || hit.at >= requested)
    {
        return Ok(hit.rows.clone());
    }
    let rows = statuses(dir).await?;
    if before == stamp(dir) {
        *cached = Some(Cached {
            at: Instant::now(),
            stamp: before,
            rows: rows.clone(),
        });
    }
    Ok(rows)
}
