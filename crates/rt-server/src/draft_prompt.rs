use serde_json::{Value, json};
pub(crate) fn prompt(goal: &str, revision: Option<&Value>) -> String {
    let example = json!({
        "goal":"建议目标",
        "tasks":[{
            "id":"one","title":"标题","files":["文件路径"],"inputs":[],"deps":[],
            "acceptance":"每小阶段换行的可复现验收条件",
            "checks":[{"name":"说明","expect":"new","script":"可执行的 Node ESM 检查脚本"}]
        }]
    });
    let direction = match revision {
        Some(data) if data.get("previousStatus").is_some() => {
            "根据失败原因和备注重新设计整个方案，从原仓库基线开始，不假设旧分支的任务已完成。"
        }
        Some(_) => "按修改意见修订旧稿，未提及部分保留。",
        None => "",
    };
    let context = revision.unwrap_or(&Value::Null);
    format!(
        "只返回 JSON 实施计划，不执行修改。仅当目标明确修复已有失败测试时设置 repairBaseline=true。原始想法 {goal}。{direction} 上下文 {context}。1-24 项任务，每项最多 4 个 checks。每项通常修改 1 到 4 个紧密相关的文件，检查脚本合计不超过 1200 字。拆分无关行为，合并紧密相关的小改动，必须一起通过测试的文件不要拆开。不要指定 owner。格式 {example}。new 修改前失败，keep 前后通过。"
    )
}
