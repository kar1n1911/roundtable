use crate::{
    ControlPlane,
    crd::*,
    run_state::{initial, mark_orphaned},
};
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunHeader {
    run_id: String,
    running: bool,
    #[serde(default)]
    waiting: Option<RunWaiting>,
    charter: CharterHeader,
}
#[derive(Deserialize)]
struct CharterHeader {
    spec: Title,
    status: CharterStatus,
}
#[derive(Deserialize)]
struct Title {
    title: String,
}

pub(crate) type Headers = HashMap<PathBuf, (SystemTime, u64, RunSummary)>;

fn summary(id: String, title: String, status: CharterStatus, waiting: Option<RunWaiting>) -> RunSummary {
    RunSummary {
        run_id: id,
        title,
        phase: status.phase,
        started_at: status.started_at,
        finished_at: status.finished_at,
        waiting,
    }
}

impl ControlPlane {
    fn load(&self, path: &Path) -> Result<RunSnapshot> {
        let mut run: RunSnapshot = serde_json::from_slice(&fs::read(path)?)?;
        if run.running && self.active_id().as_ref() != Some(&run.run_id) {
            // A concurrent finish replaces the file. Check its header before decoding again.
            let bytes = fs::read(path)?;
            let header: RunHeader = serde_json::from_slice(&bytes)?;
            if header.running {
                mark_orphaned(&mut run);
            } else {
                run = serde_json::from_slice(&bytes)?;
            }
        }
        Ok(run)
    }
    fn header(&self, path: &Path) -> Result<RunSummary> {
        let meta = path.metadata()?;
        let modified = meta.modified()?;
        if let Some((time, len, row)) = self.headers.lock().get(path)
            && *time == modified
            && *len == meta.len()
        {
            return Ok(row.clone());
        }
        let mut header: RunHeader = serde_json::from_slice(&fs::read(path)?)?;
        if header.running && self.active_id().as_ref() != Some(&header.run_id) {
            // A stale lease needs only the last event timestamp, never the artifact bodies.
            #[derive(Deserialize)]
            struct EventTime {
                at: String,
            }
            #[derive(Deserialize)]
            struct Interrupted {
                events: Vec<EventTime>,
            }
            let bytes = fs::read(path)?;
            header = serde_json::from_slice(&bytes)?;
            if header.running {
                let mut times: Interrupted = serde_json::from_slice(&bytes)?;
                let status = &mut header.charter.status;
                status.phase = "Failed".into();
                status.finished_at = Some(
                    times
                        .events
                        .pop()
                        .map_or_else(|| status.started_at.clone(), |e| e.at),
                );
            }
        }
        let row = summary(
            header.run_id,
            header.charter.spec.title,
            header.charter.status,
            header.waiting,
        );
        if !header.running {
            self.headers
                .lock()
                .insert(path.to_owned(), (modified, meta.len(), row.clone()));
        }
        Ok(row)
    }

    pub fn runs(&self) -> Result<Vec<RunSummary>> {
        let mut list = vec![];
        let mut seen = HashSet::new();
        let mut paths = HashSet::new();
        for dir in self.directories().filter(|d| d.exists()) {
            for entry in fs::read_dir(dir)? {
                let path = entry?.path();
                if path.extension().is_none_or(|x| x != "json") {
                    continue;
                }
                if let Ok(row) = self.header(&path)
                    && seen.insert(row.run_id.clone())
                {
                    list.push(row);
                }
                paths.insert(path);
            }
        }
        self.headers.lock().retain(|path, _| paths.contains(path));
        list.sort_by(|a, b| {
            b.started_at
                .cmp(&a.started_at)
                .then_with(|| b.run_id.cmp(&a.run_id))
        });
        Ok(list)
    }
    pub fn snapshot(&self, id: Option<&str>) -> Result<RunSnapshot> {
        let id = match id
            .filter(|id| !id.is_empty())
            .map(String::from)
            .or_else(|| self.active_id())
        {
            Some(id) => id,
            None => match self.runs()?.first() {
                Some(r) => r.run_id.clone(),
                None => {
                    return Ok(initial(
                        String::new(),
                        Default::default(),
                        self.resolve_nodes(&self.settings, None)?,
                    ));
                }
            },
        };
        ensure!(
            !id.is_empty()
                && id.len() <= 128
                && id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')),
            "无效运行编号"
        );
        let path = self
            .directories()
            .map(|dir| dir.join(format!("{id}.json")))
            .find(|path| path.is_file())
            .context("未找到运行记录")?;
        let run = self.load(&path)?;
        ensure!(run.run_id == id, "运行编号与文件不符");
        Ok(run)
    }
    pub(crate) fn edit_lock(&self) -> Result<fs::File> {
        fs::create_dir_all(&self.dir)?;
        ensure!(
            !self.dir.symlink_metadata()?.is_symlink(),
            "房间目录不能是符号链接"
        );
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(self.dir.join(".edits"))?;
        lock.lock()?;
        Ok(lock)
    }
    pub(crate) fn persist(&self, s: &RunSnapshot) -> Result<()> {
        ensure!(
            !s.run_id.is_empty()
                && s.run_id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')),
            "无效运行编号"
        );
        let mut tmp = tempfile::NamedTempFile::new_in(&self.dir)?;
        // Avoid issuing a write syscall for each JSON token.
        {
            use std::io::{BufWriter, Write};
            let mut writer = BufWriter::new(&mut tmp);
            serde_json::to_writer(&mut writer, s)?;
            writer.flush()?;
        }
        tmp.persist(self.dir.join(format!("{}.json", s.run_id)))?;
        Ok(())
    }

    pub(crate) fn publish(&self, s: &RunSnapshot) {
        (self.notify)(&self.room);
        let _ = self.events.send(s.run_id.clone());
    }
}
