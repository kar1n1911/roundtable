use rt_infra::{Result, ensure};
use rt_protocol::*;
use std::collections::BTreeMap;
pub type Materials = BTreeMap<String, String>;
pub fn anonymous(stage: &str, docs: &[PublishedDocument], phase: StudyPhase, member: &str) -> Materials {
    docs.iter()
        .filter(|doc| !(phase == StudyPhase::Review && stage == "answer" && doc.who == member))
        .map(|doc| (format!("{stage} {}", doc.label), doc.body.clone()))
        .collect()
}
fn excerpt(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.into();
    }
    if limit < 3 {
        return String::new();
    }
    let head = text.floor_char_boundary((limit - 3) * 3 / 5);
    let tail = text.ceil_char_boundary(text.len() - (limit - 3) * 2 / 5);
    format!("{}…{}", &text[..head], &text[tail..])
}
pub fn fit(question: &str, materials: &Materials, budget: usize) -> Result<String> {
    ensure!(matches!(budget, 32 | 64 | 96), "输入预算无效");
    let encode = |limit| {
        let entries: Materials =
            materials.iter().map(|(key, value)| (key.clone(), excerpt(value, limit))).collect();
        serde_json::json!({"question":question,"materials":entries}).to_string()
    };
    let mut best = encode(0);
    ensure!(best.len() <= budget * 1024, "题目和材料名称超出预算");
    let mut low = 0;
    let mut high = materials.values().map(String::len).max().unwrap_or_default().min(1024 * budget);
    while low < high {
        let mid = low + (high - low).div_ceil(2);
        let candidate = encode(mid);
        if candidate.len() <= budget * 1024 {
            best = candidate;
            low = mid;
        } else {
            high = mid - 1;
        }
    }
    Ok(best)
}
