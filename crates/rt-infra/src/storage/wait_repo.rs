//! Work that waits for quota, in `scheduler.db`. Claims make sure that one process resumes it once.
use super::{
    StateRepo, load,
    quota_repo::{AUTO_RESUME, Claim, list, remove},
    save, valid_name,
};
use crate::{Context, Result, ensure};
use rt_protocol::*;
use rusqlite::Transaction;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
struct Waiting {
    #[serde(flatten)]
    wait: QuotaWait,
    #[serde(default)]
    claim: Option<Claim>,
}

fn wait_key(room: &str, kind: WaitKind) -> String {
    format!("rust/wait/{room}/{}", kind.as_str())
}

/// One study at a time per room, across processes. The system frees the file when its owner dies.
pub struct StudyLease(std::fs::File);
impl Drop for StudyLease {
    fn drop(&mut self) {
        // Release before a concurrent child process has closed inherited descriptors.
        let _ = self.0.unlock();
    }
}

impl StateRepo {
    pub fn study_lease(&self, room: &str) -> Result<StudyLease> {
        ensure!(valid_name(room), "无效房间");
        let database = self.0.lock().path().map(std::path::PathBuf::from).context("没有数据库路径")?;
        let file = std::fs::File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(database.with_file_name(format!("study-{room}.lock")))?;
        file.try_lock().map_err(|_| anyhow::anyhow!("该房间正在研究"))?;
        Ok(StudyLease(file))
    }
    /// Writes a plan together with the waits it starts or ends, so no crash can separate them.
    /// `revision` is the lease of the writer. Drafts have none until they are finished.
    pub fn commit_plan<T: Serialize>(
        &self,
        room: &str,
        revision: Option<u64>,
        plan: &T,
        wait: Option<&QuotaWait>,
        ended: &[WaitKind],
    ) -> Result<()> {
        ensure!(valid_name(room), "无效房间");
        self.quota_tx(|tx| {
            if let Some(revision) = revision {
                let current = load::<u64>(tx, &format!("rust/plan-lease/{room}"))?;
                ensure!(current == Some(revision), "计划执行权已变更");
            }
            save(tx, &format!("rust/plan/{room}"), plan)?;
            for kind in ended {
                remove(tx, &wait_key(room, *kind))?;
            }
            if let Some(wait) = wait {
                ensure!(wait.room == room, "房间不符");
                save(tx, &wait_key(room, wait.kind), Waiting { wait: wait.clone(), claim: None })?;
            }
            Ok(())
        })
    }
    pub fn save_wait(&self, wait: &QuotaWait) -> Result<()> {
        ensure!(valid_name(&wait.room), "无效房间");
        let key = wait_key(&wait.room, wait.kind);
        save(&self.0.lock(), &key, Waiting { wait: wait.clone(), claim: None })
    }
    /// The waits of one room, or of all rooms.
    pub fn quota_waits(&self, room: Option<&str>) -> Result<Vec<QuotaWait>> {
        let prefix = room.map_or("rust/wait/".into(), |room| format!("rust/wait/{room}/"));
        let rows = list::<Waiting>(&self.0.lock(), &prefix)?;
        Ok(rows.into_iter().map(|row| row.wait).collect())
    }
    fn change_wait<T>(
        &self,
        room: &str,
        id: &str,
        change: impl FnOnce(&Transaction, &str, Waiting) -> Result<Option<T>>,
    ) -> Result<Option<T>> {
        self.quota_tx(|tx| {
            for kind in WaitKind::ALL {
                let key = wait_key(room, kind);
                if let Some(item) = load::<Waiting>(tx, &key)?.filter(|item| item.wait.id == id) {
                    return change(tx, &key, item);
                }
            }
            Ok(None)
        })
    }
    /// Returns false when newer work already replaced the record.
    pub fn update_wait(&self, room: &str, id: &str, update: impl FnOnce(&mut QuotaWait)) -> Result<bool> {
        let changed = self.change_wait(room, id, |tx, key, mut item| {
            update(&mut item.wait);
            if item.wait.state != WaitState::Resuming {
                item.claim = None;
            }
            ensure!(key == wait_key(&item.wait.room, item.wait.kind), "等待记录不能换房间或类型");
            save(tx, key, item)?;
            Ok(Some(()))
        })?;
        Ok(changed.is_some())
    }
    pub fn remove_wait(&self, room: &str, id: &str) -> Result<bool> {
        let removed = self.change_wait(room, id, |tx, key, _| {
            remove(tx, key)?;
            Ok(Some(()))
        })?;
        Ok(removed.is_some())
    }
    /// Takes the wait for exactly one caller. `manual` means the user clicked, which also overrides
    /// the setting, the time and an earlier stop.
    pub fn claim_wait(
        &self,
        room: &str,
        id: &str,
        manual: bool,
        now: i64,
        ttl: i64,
    ) -> Result<Option<QuotaWait>> {
        self.change_wait(room, id, |tx, key, mut item| {
            let held = item.claim.as_ref().is_some_and(|claim| claim.expires_ms > now);
            let due = item.wait.resume_at_ms.is_some_and(|at| at <= now);
            let automatic = due
                && item.wait.state != WaitState::NeedsUser
                && load::<bool>(tx, AUTO_RESUME)?.unwrap_or(true);
            if held || !(manual || automatic) {
                return Ok(None);
            }
            item.wait.state = WaitState::Resuming;
            let id = uuid::Uuid::new_v4().to_string();
            item.claim = Some(Claim { id, expires_ms: now.saturating_add(ttl) });
            let wait = item.wait.clone();
            save(tx, key, item)?;
            Ok(Some(wait))
        })
    }
    /// Gives back claims of processes that died while resuming, except in rooms that are `busy`.
    pub fn recover_waits(&self, now: i64, busy: impl Fn(&str) -> bool) -> Result<usize> {
        self.quota_tx(|tx| {
            let mut count = 0;
            for mut item in list::<Waiting>(tx, "rust/wait/")? {
                let held = item.claim.as_ref().is_some_and(|claim| claim.expires_ms > now);
                if item.wait.state == WaitState::Resuming && !held && !busy(&item.wait.room) {
                    item.wait.state = WaitState::Waiting;
                    item.claim = None;
                    save(tx, &wait_key(&item.wait.room, item.wait.kind), item)?;
                    count += 1;
                }
            }
            Ok(count)
        })
    }
}
