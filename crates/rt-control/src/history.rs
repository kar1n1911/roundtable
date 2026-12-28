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
                        self.settings.resolve(self.defaults.clone())?,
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
        self.load(&path)
    }
}
