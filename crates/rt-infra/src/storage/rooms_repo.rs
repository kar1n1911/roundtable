use crate::{Result, ensure};
use parking_lot::Mutex;
use rt_protocol::*;
use rusqlite::{Connection, TransactionBehavior, params};
use std::path::Path;
pub struct RoomsRepo(pub(super) Mutex<Connection>);
#[derive(serde::Serialize)]
pub struct Board {
    pub events: Vec<BoardEvent>,
    pub tasks: Vec<BoardTask>,
    pub cursor: i64,
}

pub(super) fn record(
    db: &Connection,
    room: &str,
    who: &str,
    op: &str,
    body: &str,
    id: Option<i64>,
) -> Result<i64> {
    db.execute(
        "INSERT INTO events(room,who,op,body,task) VALUES(?,?,?,?,?)",
        params![room, who, op, body, id],
    )?;
    Ok(db.last_insert_rowid())
}
fn check(room: &str, who: &str, body: &str, required: bool) -> Result<()> {
    ensure!(super::valid_name(room) && super::valid_name(who), "无效名称");
    ensure!(!body.contains('\0') && (!required || !body.trim().is_empty()), "无效正文");
    ensure!(who != DEFAULT_USER_NAME || body.encode_utf16().count() <= 4000, "限4000字符");
    Ok(())
}
impl RoomsRepo {
    pub fn open(dir: &Path) -> Result<Self> {
        let connection = super::open(dir, "rooms.db")?;
        connection.execute_batch(
            "CREATE TABLE IF NOT EXISTS events(
                seq INTEGER PRIMARY KEY,room TEXT,who TEXT,op TEXT,body TEXT,
                task INTEGER,at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS byroom ON events(room,seq);
            CREATE TABLE IF NOT EXISTS tasks(
                id INTEGER PRIMARY KEY,room TEXT,title TEXT,state TEXT,owner TEXT,result TEXT
            );
            CREATE TABLE IF NOT EXISTS reports(
                round TEXT,phase TEXT,room TEXT,question TEXT,documents TEXT,PRIMARY KEY(round,phase)
            );
            CREATE TABLE IF NOT EXISTS research_links(
                room TEXT,round TEXT,parent TEXT,phase TEXT,kind TEXT,PRIMARY KEY(room,round)
            );",
        )?;
        Ok(Self(connection.into()))
    }
    pub fn rooms(&self) -> Result<Vec<String>> {
        Ok(self
            .0
            .lock()
            .prepare("SELECT DISTINCT room FROM events")?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?)
    }
    pub fn read_board(&self, room: &str, after: i64) -> Result<Board> {
        ensure!(super::valid_name(room) && after >= 0, "无效房间或游标");
        let mut connection = self.0.lock();
        let transaction = connection.transaction()?;
        let order = if after == 0 { "DESC" } else { "ASC" };
        let sql = format!(
            "SELECT seq,who,op,body,task,at FROM events
            WHERE room=? AND seq>? ORDER BY seq {order} LIMIT 30"
        );
        let mut events = transaction
            .prepare(&sql)?
            .query_map(params![room, after], event_from_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if after == 0 {
            events.reverse()
        }
        let cursor = events.last().map_or(after, |event| event.seq);
        let tasks = transaction
            .prepare(
                "SELECT id,title,state,owner,result FROM tasks WHERE room=?
             ORDER BY state='done',id DESC LIMIT 50",
            )?
            .query_map([room], task_from_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        transaction.commit()?;
        Ok(Board { events, tasks, cursor })
    }
    pub fn post_message(&self, room: &str, who: &str, body: &str) -> Result<i64> {
        check(room, who, body, true)?;
        record(&self.0.lock(), room, who, "say", body.trim(), None)
    }
    pub fn create_task(&self, room: &str, who: &str, title: &str) -> Result<i64> {
        check(room, who, title, true)?;
        let mut connection = self.0.lock();
        let transaction = connection.transaction()?;
        transaction
            .execute("INSERT INTO tasks(room,title,state) VALUES(?,?,'open')", [room, title.trim()])?;
        let id = transaction.last_insert_rowid();
        record(&transaction, room, who, "task", title.trim(), Some(id))?;
        transaction.commit()?;
        Ok(id)
    }
    pub fn transition_task(
        &self,
        room: &str,
        who: &str,
        id: i64,
        op: TaskBoardOp,
        body: &str,
    ) -> Result<()> {
        use TaskBoardOp::*;
        check(room, who, body, matches!(op, Submit | Reject))?;
        let body = body.trim();
        let mut connection = self.0.lock();
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let rule = match op {
            Claim => "state='working',owner=?3 WHERE state='open'",
            Release => "state='open',owner=NULL WHERE state='working' AND owner=?3",
            Reclaim if who == DEFAULT_USER_NAME => {
                "state='open',owner=NULL WHERE state IN ('working','review')"
            }
            Submit => "state='review',result=?4 WHERE state='working' AND owner=?3",
            Approve => "state='done' WHERE state='review' AND owner<>?3",
            Reject => "state='working' WHERE state='review' AND owner<>?3",
            Close if who == DEFAULT_USER_NAME => "state='done' WHERE state<>'done'",
            _ => crate::bail!("仅用户可操作"),
        };
        let sql =
            format!("UPDATE tasks SET {rule} AND room=?1 AND id=?2 AND ?3 IS NOT NULL AND ?4 IS NOT NULL");
        ensure!(transaction.execute(&sql, params![room, id, who, body])? == 1, "状态或身份不允许此操作");
        let (action, text) =
            if op == Reclaim { ("release", "用户收回任务") } else { (op.as_db_op(), body) };
        record(&transaction, room, who, action, text, Some(id))?;
        Ok(transaction.commit()?)
    }
}

fn event_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BoardEvent> {
    Ok(BoardEvent {
        seq: row.get(0)?,
        who: row.get(1)?,
        op: row.get(2)?,
        body: row.get(3)?,
        task: row.get(4)?,
        at: row.get(5)?,
    })
}
fn task_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BoardTask> {
    Ok(BoardTask {
        id: row.get(0)?,
        title: row.get(1)?,
        state: row.get(2)?,
        owner: row.get(3)?,
        result: row.get(4)?,
    })
}
