use rt_infra::{Result, ensure};
use rt_protocol::PlanTaskSpec;
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Ask { to: String, question: String },
    WaitFor { task: String },
    Extend { files: Vec<String> },
    Supplement { task: PlanTaskSpec },
    Revision { task: String, feedback: String },
}
#[derive(Default)]
pub struct Coordination {
    pub messages: Vec<(String, Request)>,
}
impl Coordination {
    pub fn submit(&mut self, from: &str, request: Request) -> Result<()> {
        let valid = match &request {
            Request::Ask { to, question } => from != to && !to.is_empty() && !question.trim().is_empty(),
            Request::WaitFor { task } => task != from && !task.is_empty(),
            Request::Extend { files } => {
                !files.is_empty()
                    && files
                        .iter()
                        .all(|file| crate::schema::safe_path(std::path::Path::new(""), file).is_ok())
            }
            Request::Supplement { task } => !task.id.is_empty() && task.id != from,
            Request::Revision { task, feedback } => !task.is_empty() && !feedback.trim().is_empty(),
        };
        ensure!(valid, "协作请求无效");
        self.messages.push((from.into(), request));
        Ok(())
    }
}

impl Coordination {
    /// Produce a separate draft. The approved graph is never mutated by a worker.
    pub fn propose(
        &self,
        root: &std::path::Path,
        approved: &rt_protocol::PlanGraphSpec,
    ) -> Result<rt_protocol::PlanGraphSpec> {
        use rt_infra::Context;
        let mut draft = approved.clone();
        for (from, request) in &self.messages {
            let origin = draft.tasks.iter_mut().find(|task| task.id == *from).context("未知请求任务")?;
            match request {
                Request::WaitFor { task } => {
                    if !origin.deps.contains(task) {
                        origin.deps.push(task.clone());
                    }
                }
                Request::Extend { files } => {
                    for path in files {
                        if !origin.files.contains(path) {
                            origin.files.push(path.clone());
                        }
                    }
                }
                Request::Supplement { task } => draft.tasks.push(task.clone()),
                Request::Revision { task, feedback } => {
                    let target =
                        draft.tasks.iter_mut().find(|item| item.id == *task).context("未知修订任务")?;
                    target.acceptance.push_str(&format!("\n{feedback}"));
                }
                Request::Ask { .. } => {}
            }
        }
        crate::schema::validate(root, &mut draft, false)?;
        Ok(draft)
    }
    pub fn questions_for<'a>(&'a self, recipient: &str) -> Vec<(&'a str, &'a str)> {
        self.messages
            .iter()
            .filter_map(|(author, request)| match request {
                Request::Ask { to, question } if to == recipient => {
                    Some((author.as_str(), question.as_str()))
                }
                _ => None,
            })
            .collect()
    }
}
