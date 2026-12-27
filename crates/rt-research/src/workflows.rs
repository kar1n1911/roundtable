use rt_infra::{Result, StateRepo, ensure, storage::valid_name};
use rt_protocol::*;
pub fn builtins() -> Vec<WorkflowTemplate> {
    use WorkflowMode::*;
    [
        (
            "paper",
            "论文审查",
            "核对论文主张、方法和实验",
            "论文正文",
            "按重要性列出证据、影响与修改建议",
            Full,
        ),
        (
            "audit",
            "项目审计",
            "审计项目目标、实际实现和测试覆盖",
            "项目目录或源码",
            "给出严重程度、位置和验收步骤",
            Full,
        ),
        (
            "experiment",
            "实验设计",
            "制定可检验的假设",
            "可附研究计划",
            "列出基线、变量、步骤、成功标准与有效性威胁",
            Auto,
        ),
        ("writing", "文档编写", "根据材料撰写文档", "可附模板或初稿", "交付完整 Markdown 正文", Quick),
    ]
    .into_iter()
    .map(|(id, name, brief, requirement, output, mode)| WorkflowTemplate {
        id: id.into(),
        name: name.into(),
        builtin: true,
        brief: brief.into(),
        requirement: requirement.into(),
        output: output.into(),
        mode,
        min_files: usize::from(id == "paper"),
        participants: vec![],
        budget: 0,
        recover: true,
    })
    .collect()
}
pub fn list(repo: &StateRepo, room: &str) -> Result<Vec<WorkflowTemplate>> {
    let mut items = builtins();
    items.extend(repo.load_workflows(room)?);
    Ok(items)
}
pub fn validate(item: &WorkflowTemplate) -> Result<()> {
    for (value, max) in
        [(&item.name, 40), (&item.brief, 600), (&item.requirement, 240), (&item.output, 400)]
    {
        ensure!(!value.trim().is_empty() && value.chars().count() <= max, "工作流字段无效");
    }
    ensure!(item.min_files <= 6 && matches!(item.budget, 0 | 32 | 64 | 96), "预算或材料数量无效");
    let mut names = std::collections::HashSet::new();
    ensure!(
        item.participants.len() != 1
            && item.participants.iter().all(|name| valid_name(name) && names.insert(name)),
        "成员无效"
    );
    Ok(())
}
pub fn save(repo: &StateRepo, room: &str, mut item: WorkflowTemplate) -> Result<()> {
    validate(&item)?;
    ensure!(
        !item.builtin && !builtins().iter().any(|entry| entry.id == item.id || entry.name == item.name),
        "内置模板不能覆盖"
    );
    let mut items = repo.load_workflows(room)?;
    ensure!(!items.iter().any(|entry| entry.name == item.name && entry.id != item.id), "重名模板");
    if item.id.is_empty() {
        item.id = uuid::Uuid::new_v4().to_string();
    }
    items.retain(|entry| entry.id != item.id);
    ensure!(items.len() < 30, "每房间最多 30 个模板");
    items.push(item);
    repo.save_workflows(room, &items)
}
pub fn delete(repo: &StateRepo, room: &str, id: &str) -> Result<()> {
    let mut items = repo.load_workflows(room)?;
    ensure!(items.iter().any(|entry| entry.id == id), "未找到自定义工作流");
    items.retain(|entry| entry.id != id);
    repo.save_workflows(room, &items)
}
