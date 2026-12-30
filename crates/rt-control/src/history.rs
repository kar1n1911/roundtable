use crate::{
    ControlPlane,
    crd::*,
    run_state::{initial, mark_orphaned},
};
use anyhow::{Context, Result, ensure};
use std::{fs, path::Path};

impl ControlPlane {
    fn load(&self, path: &Path) -> Result<RunSnapshot> {
        let read = || -> Result<RunSnapshot> { Ok(serde_json::from_slice(&fs::read(path)?)?) };
        let mut run = read()?;
        if run.running && self.active_id().as_ref() != Some(&run.run_id) {
            // It may have finished after the first read, so only the second one proves it dead.
            run = read()?;
            if run.running {
                mark_orphaned(&mut run);
            }
        }
        Ok(run)
    }
    pub fn runs(&self) -> Result<Vec<RunSummary>> {
        let mut list = vec![];
        for dir in self.directories().filter(|d| d.exists()) {
            for entry in fs::read_dir(dir)? {
                let path = entry?.path();
                if path.extension().is_none_or(|x| x != "json") {
                    continue;
                }
                let Ok(run) = self.load(&path) else {
                    continue;
                };
                if list.iter().any(|r: &RunSummary| r.run_id == run.run_id) {
                    continue;
                }
                let status = run.charter.status;
                list.push(RunSummary {
                    run_id: run.run_id,
                    title: run.charter.spec.title,
                    phase: status.phase,
                    started_at: status.started_at,
                    finished_at: status.finished_at,
                });
            }
        }
        list.sort_by(|a, b| b.started_at.cmp(&a.started_at));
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
        serde_json::to_writer(&mut tmp, s)?;
        tmp.persist(self.dir.join(format!("{}.json", s.run_id)))?;
        (self.notify)(&self.room);
        let _ = self.events.send(s.run_id.clone());
        Ok(())
    }
}
