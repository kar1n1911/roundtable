use crate::{Context, Result, ensure, workspace::project_room_id};
use parking_lot::Mutex;
use rt_protocol::*;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Serialize, de::DeserializeOwned};
use std::path::Path;
pub struct StateRepo(pub(super) Mutex<Connection>);
pub(super) fn load<T: DeserializeOwned>(db: &Connection, key: &str) -> Result<Option<T>> {
    let raw: Option<String> = db
        .prepare_cached("SELECT v FROM kv WHERE k=?")?
        .query_row([key], |row| row.get(0))
        .optional()?;
    Ok(raw.map(|value| serde_json::from_str(&value)).transpose()?)
}
pub(super) fn save<T: Serialize>(db: &Connection, key: &str, value: T) -> Result<()> {
    db.prepare_cached("INSERT OR REPLACE INTO kv VALUES(?,?)")?
        .execute(params![key, serde_json::to_string(&value)?])?;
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
    pub fn automation(&self, room: &str) -> Result<(bool, bool)> {
        let db = self.0.lock();
        let prefs = load::<serde_json::Value>(&db, &automation_key(room))?.unwrap_or_default();
        Ok((
            prefs["enabled"].as_bool().unwrap_or(false),
            load(&db, ALLOW)?.unwrap_or(false),
        ))
    }
    pub fn set_automation(&self, room: &str, enabled: Option<bool>, allow: Option<bool>) -> Result<()> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        if let Some(value) = enabled {
            save(
                &tx,
                &automation_key(room),
                serde_json::json!({"enabled":value,"policyVersion":1}),
            )?;
        }
        if let Some(value) = allow {
            save(&tx, ALLOW, value)?;
        }
        Ok(tx.commit()?)
    }

    // The kernel releases the exclusive lock on crash. The durable generation
    // distinguishes successive owners without expiring a live long-running job.
    pub fn plan_lease(&self, room: &str) -> Result<PlanLease> {
        ensure!(super::valid_name(room), "无效房间");
        let mut db = self.0.lock();
        let path =
            Path::new(db.path().context("没有数据库路径")?).with_file_name(format!("plan-{room}.lock"));
        let file = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path)?;
        file.try_lock().map_err(|_| anyhow::anyhow!("计划正在运行"))?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let key = format!("rust/plan-lease/{room}");
        let revision = load::<u64>(&tx, &key)?.unwrap_or(0) + 1;
        save(&tx, &key, revision)?;
        tx.commit()?;
        Ok(PlanLease {
            _file: file,
            revision,
        })
    }
    pub fn save_owned_plan<T: Serialize>(&self, room: &str, revision: u64, plan: &T) -> Result<()> {
        let mut db = self.0.lock();
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        ensure!(
            load::<u64>(&tx, &format!("rust/plan-lease/{room}"))? == Some(revision),
            "计划执行权已变更"
        );
        save(&tx, &format!("rust/plan/{room}"), plan)?;
        Ok(tx.commit()?)
    }

    pub fn record_call(&self, room: &str, phase: &str) -> Result<()> {
        self.record_assignment(room, phase, None)
    }
    pub fn record_assignment(&self, room: &str, phase: &str, reviewer: Option<&str>) -> Result<()> {
        self.transition(&format!("rust/plan/{room}"), |p| {
            ensure!(
                matches!(p["status"].as_str(), Some("planning" | "running")),
                "计划已停止"
            );
            if let Some(who) = reviewer {
                let id = p["automation"]["taskId"].clone();
                if let Some(row) = p["tasks"].as_array_mut()
                    .and_then(|rows| rows.iter_mut().find(|r| r["id"] == id && r["state"] == "working"))
                {
                    row["reviewer"] = who.into();
                }
            }
            let calls = p["automation"]["callsUsed"].as_u64().unwrap_or(0);
            p["automation"]["callsUsed"] = (calls + 1).into();
            if phase != "implementing" || p["automation"]["phase"] != "repairing" {
                p["automation"]["phase"] = phase.into();
            }
            Ok(())
        })
    }

    pub fn reset_permissions(&self) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM kv WHERE k LIKE 'rust/permission/%'", [])?;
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
            Lease {
                owner: owner.into(),
                expires_ms: now.saturating_add(ttl),
            },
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
            .prepare_cached(sql)?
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
        Ok(
            load::<serde_json::Value>(&self.0.lock(), &format!("project/{room}"))?
                .and_then(|project| project["path"].as_str().map(String::from)),
        )
    }
    pub fn register_project(&self, path: &str) -> Result<String> {
        let room = project_room_id(path);
        let mut connection = self.0.lock();
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut recent: Vec<String> = load(&transaction, "recent-projects")?.unwrap_or_default();
        recent.retain(|entry| entry != path && Path::new(entry).is_dir());
        recent.insert(0, path.into());
        recent.truncate(8);
        save(
            &transaction,
            &format!("project/{room}"),
            serde_json::json!({"path":path}),
        )?;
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
    fn transition(&self, key: &str, update: impl FnOnce(&mut serde_json::Value) -> Result<()>) -> Result<()> {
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
            ensure!(
                matches!(plan["status"].as_str(), Some("running" | "planning")),
                "没有运行中的计划"
            );
            if plan["status"] == "planning" && plan["previous"]["spec"].is_object() {
                *plan = plan["previous"].take();
            } else {
                plan["status"] = "stopped".into();
            }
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

pub struct PlanLease {
    _file: std::fs::File,
    pub revision: u64,
}
const ALLOW: &str = "rust/automation/allow_auto_approve";
fn automation_key(room: &str) -> String {
    if room == "allow_auto_approve" {
        format!("rust/automation/rooms/{room}")
    } else {
        format!("rust/automation/{room}")
    }
}
impl Drop for PlanLease {
    fn drop(&mut self) {
        // Release before a concurrent child process has closed inherited descriptors.
        let _ = self._file.unlock();
    }
}
