use crate::{ControlPlane, crd::RunSnapshot, lease::Lease};
use anyhow::{Result, ensure};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::Path,
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectBrief {
    pub room: String,
    pub project_state: String,
    pub has_project: bool,
    pub project_name: Option<String>,
    pub project_path: Option<String>,
    pub git_branch: Option<String>,
    pub file_count: usize,
    pub manifests: Vec<String>,
    pub top_entries: Vec<String>,
    pub readme_summary: Option<String>,
    pub run_count: usize,
}

fn prefix(path: &Path) -> Option<String> {
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = vec![];
    fs::File::open(path)
        .ok()?
        .take(4096)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(String::from_utf8_lossy(&bytes).trim().to_owned())
}
impl ProjectBrief {
    fn scan(&mut self, root: &Path, deadline: Instant) {
        self.project_path = Some(root.to_string_lossy().into());
        self.project_name = root.file_name().map(|n| n.to_string_lossy().into());
        self.readme_summary =
            prefix(&root.join("README.md")).map(|s| s.chars().take(240).collect());
        if root
            .join(".git")
            .symlink_metadata()
            .is_ok_and(|m| m.is_dir())
        {
            self.git_branch = prefix(&root.join(".git/HEAD"))
                .and_then(|s| s.strip_prefix("ref: refs/heads/").map(str::to_owned));
        }
        let mut stack = vec![root.to_owned()];
        while let Some(dir) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                if Instant::now() >= deadline {
                    return;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if matches!(
                    name.as_str(),
                    ".git"
                        | "target"
                        | "node_modules"
                        | "dist"
                        | ".build"
                        | ".DS_Store"
                        | ".venv"
                        | "__pycache__"
                ) {
                    continue;
                }
                let Ok(ty) = entry.file_type() else { continue };
                if ty.is_dir() {
                    stack.push(entry.path())
                } else if ty.is_file() {
                    self.file_count += 1;
                    if matches!(
                        name.as_str(),
                        "Cargo.toml"
                            | "package.json"
                            | "pyproject.toml"
                            | "Package.swift"
                            | "go.mod"
                            | "pom.xml"
                            | "build.gradle"
                            | "requirements.txt"
                            | "Gemfile"
                            | "CMakeLists.txt"
                            | "composer.json"
                            | "deno.json"
                    ) {
                        self.manifests.push(
                            entry
                                .path()
                                .strip_prefix(root)
                                .unwrap()
                                .to_string_lossy()
                                .replace('\\', "/"),
                        );
                    }
                } else {
                    continue;
                }
                if dir == root {
                    self.top_entries.push(name);
                }
            }
        }
    }

    pub fn goal(&self, focus: Option<&str>) -> String {
        format!(
            "请只读分析项目 {} 的实际代码与清单，说明入口、架构、模块职责、数据流、优势和风险，并按优先级给出有文件依据的改进建议。\n清单：{}\n顶层目录及文件：{}\n关注重点：{}",
            self.project_name.as_deref().unwrap_or_default(),
            self.manifests.join(", "),
            self.top_entries.join(", "),
            focus.unwrap_or("整体架构")
        )
    }
}
impl ControlPlane {
    pub fn project_brief(&self, project: Option<&Path>) -> Result<ProjectBrief> {
        let deadline = Instant::now() + Duration::from_millis(20);
        let mut runs = HashSet::new();
        for dir in self.directories().filter(|d| d.exists()) {
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                if entry.file_type()?.is_file()
                    && entry.path().extension().is_some_and(|x| x == "json")
                {
                    runs.insert(entry.file_name());
                }
            }
        }
        let mut brief = ProjectBrief {
            room: self.room.clone(),
            run_count: runs.len(),
            project_state: "idea_only".into(),
            ..Default::default()
        };
        if let Some(root) = project.filter(|p| p.is_dir()) {
            brief.has_project = true;
            brief.project_state = if runs.is_empty() && self.active_id().is_none() {
                "untouched_project"
            } else {
                "worked_project"
            }
            .into();
            brief.scan(root, deadline);
            brief.top_entries.sort();
            brief.top_entries.truncate(12);
            brief.manifests.sort();
        }
        Ok(brief)
    }
    pub fn import_blueprint(&self, mut run: RunSnapshot, path: &str) -> Result<()> {
        ensure!(
            run.charter.status.phase == "Completed" && !run.running,
            "蓝图尚未完成"
        );
        let lease = Lease::acquire(&self.dir, &run.run_id)?;
        let edits = self.edits.lock();
        let file = self.edit_lock()?;
        ensure!(
            !self.dir.join(format!("{}.json", run.run_id)).exists(),
            "已有同名运行"
        );
        run.charter.spec.cwd = path.into();
        run.charter.meta.resource_version += 1;
        self.persist(&run)?;
        drop(file);
        drop(edits);
        drop(lease);
        self.publish(&run);
        Ok(())
    }
}
