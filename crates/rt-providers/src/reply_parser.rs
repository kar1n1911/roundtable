use rt_infra::{Context, Result, ensure};
use serde_json::Value;
pub fn parse_reply(raw: &str) -> Result<Value> {
    let start = raw.find('{').context("缺少 JSON")?;
    let mut stream = serde_json::Deserializer::from_str(&raw[start..]).into_iter::<Value>();
    let value = stream.next().context("缺少回复")??;
    ensure!(!raw[start + stream.byte_offset()..].contains(['{', '}']), "有多个对象或括号不匹配");
    Ok(value)
}
pub fn extract_final(raw: &str) -> Result<String> {
    let (_, tail) = raw.rsplit_once("<roundtable-final>").context("缺少终稿")?;
    let (body, _) = tail.split_once("</roundtable-final>").context("终稿不完整")?;
    ensure!(!body.trim().is_empty(), "终稿为空");
    Ok(body.trim().into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn balanced() {
        assert_eq!(parse_reply(r#"prefix {"body":"}","nested":{"ok":true}} suffix"#).unwrap()["body"], "}");
        assert!(parse_reply("{} {}").is_err());
    }
    #[test]
    fn final_only() {
        assert_eq!(extract_final("notes<roundtable-final>答案</roundtable-final>").unwrap(), "答案");
        assert!(extract_final("<roundtable-final>partial").is_err());
    }
    #[test]
    fn sessions() {
        use crate::*;
        let dir = tempfile::tempdir().unwrap();
        let registry = ProviderRegistry::at(dir.path().into());
        assert_eq!(registry.iter().count(), 6);
        for (id, flag) in [("claude", "--no-session-persistence"), ("codex", "--ephemeral")] {
            let adapter = registry.get(id).unwrap();
            let mut request = Request::default();
            assert!(adapter.build_invocation(&request).unwrap().args.contains(&flag.to_owned()));
            request.session = SessionMode::Persistent { session_id: "abc".into(), resume: true };
            let args = adapter.build_invocation(&request).unwrap().args;
            assert!(args.contains(&"abc".into()) && !args.contains(&flag.to_owned()));
        }
    }
}
