use crate::{Context, Result, ensure, workspace::project_room_id};
use parking_lot::Mutex;
use rt_protocol::*;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Serialize, de::DeserializeOwned};
use std::path::Path;
pub struct StateRepo(Mutex<Connection>);
fn load<T: DeserializeOwned>(db: &Connection, key: &str) -> Result<Option<T>> {
    let raw: Option<String> =
        db.query_row("SELECT v FROM kv WHERE k=?", [key], |row| row.get(0)).optional()?;
    Ok(raw.map(|value| serde_json::from_str(&value)).transpose()?)
}
fn save<T: Serialize>(db: &Connection, key: &str, value: T) -> Result<()> {
    db.execute("INSERT OR REPLACE INTO kv VALUES(?,?)", params![key, serde_json::to_string(&value)?])?;
    Ok(())
}
#[derive(Serialize, serde::Deserialize, Debug)]
pub struct Lease {
    pub owner: String,
    pub expires_ms: i64,
}
impl StateRepo {
    pub fn open(dir: &Path) -> Result<Self> {
        let connection = super::open(dir, "scheduler.db")?;
        connection.execute_batch("CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT);")?;
        Ok(Self(connection.into()))
    }
    pub fn reset_permissions(&self) -> Result<()> {
        self.0.lock().execute("DELETE FROM kv WHERE k LIKE 'rust/permission/%'", [])?;
        Ok(())
    }
    pub fn lease(&self) -> Result<Option<Lease>> {
        load(&self.0.lock(), "rust/lease")
    }
    pub fn acquire_lease(&self, owner: &str, now: i64, ttl: i64) -> Result<()> {
        let mut connection = self.0.lock();
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let previous = load::<Lease>(&transaction, "rust/lease")?;
        ensure!(
            ttl > 0 && previous.is_none_or(|lease| lease.owner == owner || lease.expires_ms <= now),
            "后台已运行"
        );
        save(
            &transaction,
            "rust/lease",
            Lease { owner: owner.into(), expires_ms: now.saturating_add(ttl) },
        )?;
        Ok(transaction.commit()?)
    }
    pub fn release_lease(&self, owner: &str) -> Result<()> {
        let mut connection = self.0.lock();
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if load::<Lease>(&transaction, "rust/lease")?.is_some_and(|lease| lease.owner == owner) {
            transaction.execute("DELETE FROM kv WHERE k = 'rust/lease'", [])?;
        }
        Ok(transaction.commit()?)
    }
    pub fn rooms(&self) -> Result<Vec<String>> {
        let sql = "SELECT substr(k,14) FROM kv WHERE k LIKE 'rust/members/%'
                 UNION SELECT substr(k,9) FROM kv WHERE k LIKE 'project/%'
                 UNION SELECT substr(k,12) FROM kv WHERE k LIKE 'rust/study/%'
                 UNION SELECT substr(k,11) FROM kv WHERE k LIKE 'rust/plan/%'";
        let rooms = self
            .0
            .lock()
            .prepare(sql)?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rooms)
    }
    pub fn note(&self, room: &str, who: &str) -> Result<String> {
        Ok(load(&self.0.lock(), &format!("rust/notes/{room}/{who}"))?.unwrap_or_default())
    }
    pub fn set_note(&self, room: &str, who: &str, note: &str) -> Result<()> {
        save(
            &self.0.lock(),
            &format!("rust/notes/{room}/{who}"),
            note.chars().take(480).collect::<String>(),
        )
    }
    pub fn load_members(&self, room: &str) -> Result<Vec<MemberRecord>> {
        Ok(load(&self.0.lock(), &format!("rust/members/{room}"))?.unwrap_or_default())
    }
    pub fn save_members(&self, room: &str, members: &[MemberRecord]) -> Result<()> {
        ensure!(members.iter().all(|member| member.room == room), "房间不符");
        save(&self.0.lock(), &format!("rust/members/{room}"), members)
    }
    pub fn get_project_path(&self, room: &str) -> Result<Option<String>> {
        Ok(load::<serde_json::Value>(&self.0.lock(), &format!("project/{room}"))?
            .and_then(|project| project["path"].as_str().map(String::from)))
    }
    pub fn register_project(&self, path: &str) -> Result<String> {
        let room = project_room_id(path);
        let mut connection = self.0.lock();
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut recent: Vec<String> = load(&transaction, "recent-projects")?.unwrap_or_default();
        recent.retain(|entry| entry != path && Path::new(entry).is_dir());
        recent.insert(0, path.into());
        recent.truncate(8);
        save(&transaction, &format!("project/{room}"), serde_json::json!({"path":path}))?;
        save(&transaction, "recent-projects", recent)?;
        transaction.commit()?;
        Ok(room)
    }
    pub fn list_recent_projects(&self) -> Result<Vec<String>> {
        let mut recent: Vec<String> = load(&self.0.lock(), "recent-projects")?.unwrap_or_default();
        recent.retain(|path| Path::new(path).is_dir());
        Ok(recent)
    }
    pub fn get_room_permission(&self, room: &str) -> Result<WorkspacePermission> {
        Ok(load(&self.0.lock(), &format!("rust/permission/{room}"))?.unwrap_or_default())
    }
    pub fn set_room_permission(&self, room: &str, permission: WorkspacePermission) -> Result<()> {
        save(&self.0.lock(), &format!("rust/permission/{room}"), permission)
    }
    pub fn load_workflows(&self, room: &str) -> Result<Vec<WorkflowTemplate>> {
        Ok(load(&self.0.lock(), &format!("rust/workflows/{room}"))?.unwrap_or_default())
    }
    pub fn save_workflows(&self, room: &str, items: &[WorkflowTemplate]) -> Result<()> {
        save(&self.0.lock(), &format!("rust/workflows/{room}"), items)
    }
    // Check and change the same persisted revision even when multiple hosts share the database.
    fn transition(
        &self,
        key: &str,
        update: impl FnOnce(&mut serde_json::Value) -> Result<()>,
    ) -> Result<()> {
        let mut connection = self.0.lock();
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut state = load(&transaction, key)?.context("没有可恢复的记录")?;
        update(&mut state)?;
        save(&transaction, key, state)?;
        Ok(transaction.commit()?)
    }

    pub fn cancel_active_study(&self, room: &str, round: &str) -> Result<()> {
        self.transition(&format!("rust/study/{room}"), |study| {
            ensure!(study["round"] == round, "轮次已变化");
            let phase: StudyPhase = serde_json::from_value(study["phase"].clone())?;
            ensure!(phase.is_active(), "研究已结束");
            study["phase"] = serde_json::to_value(StudyPhase::Cancelled)?;
            if let Some(seats) = study["seats"].as_array_mut() {
                for seat in seats {
                    if seat["state"] == phase.as_str() {
                        seat["state"] = "cancelled".into();
                    }
                }
            }
            Ok(())
        })
    }

    pub fn stop_active_plan(&self, room: &str) -> Result<()> {
        self.transition(&format!("rust/plan/{room}"), |plan| {
            ensure!(matches!(plan["status"].as_str(), Some("running" | "planning")), "没有运行中的计划");
            plan["status"] = "stopped".into();
            Ok(())
        })
    }

    pub fn load_study_state<T: DeserializeOwned>(&self, room: &str) -> Result<Option<T>> {
        load(&self.0.lock(), &format!("rust/study/{room}"))
    }
    pub fn save_study_state<T: Serialize>(&self, room: &str, state: T) -> Result<()> {
        save(&self.0.lock(), &format!("rust/study/{room}"), state)
    }
    pub fn load_plan_state<T: DeserializeOwned>(&self, room: &str) -> Result<Option<T>> {
        load(&self.0.lock(), &format!("rust/plan/{room}"))
    }
    pub fn save_plan_state<T: Serialize>(&self, room: &str, state: T) -> Result<()> {
        save(&self.0.lock(), &format!("rust/plan/{room}"), state)
    }
}
