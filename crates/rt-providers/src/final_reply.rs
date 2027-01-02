use rt_infra::Result;

#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub enum ReplyContract {
    #[default]
    Plain,
    Final,
    Verdict,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum Gap {
    #[error("没有交出终稿，只返回了过程说明")]
    NoFinal,
    #[error("读取文件的请求被拒绝，没有交出终稿")]
    ReadDenied,
    #[error("命令请求被拒绝，没有交出终稿")]
    CommandDenied,
    #[error("工具请求被拒绝，没有交出终稿")]
    ToolDenied,
}

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct IncompleteReply(pub Gap);

impl Gap {
    pub fn correction(self) -> &'static str {
        match self {
            Self::NoFinal => "上次只有过程说明。完成阅读后直接输出终稿。",
            Self::ReadDenied => "只读取工作区内允许访问的文件，缺少证据请明确说明并交付终稿。",
            Self::CommandDenied => "不要调用终端，使用内置读取和搜索工具后直接交付终稿。",
            Self::ToolDenied => "避免需要确认的工具，根据可用材料直接交付终稿。",
        }
    }
}

const BEGIN: &str = "<roundtable-final>";
const END: &str = "</roundtable-final>";

pub(crate) fn tagged(text: &str) -> Option<String> {
    let markers = text.split_inclusive('\n').scan(0, |offset, line| {
        let start = *offset;
        *offset += line.len();
        Some((line.trim(), start, *offset))
    });
    let mut start = None;
    let mut last = None;
    for (line, i, j) in markers {
        match line {
            BEGIN if start.is_some() => return None,
            BEGIN => start = Some(j),
            END => last = Some(text[start.take()?..i].trim()),
            _ => {}
        }
    }
    if start.is_some() {
        return None;
    }
    if let Some(body) = last {
        return (!body.is_empty()).then(|| body.to_owned());
    }
    let mut rest = text;
    while let Some((before, after)) = rest.split_once(BEGIN) {
        let (body, next) = after.split_once(END)?;
        if before.contains(END) || body.contains(BEGIN) {
            return None;
        }
        rest = next;
    }
    if rest.contains(END) {
        return None;
    }
    crate::reply_parser::extract_final(text).ok()
}

impl ReplyContract {
    pub(crate) fn instruct(self, prompt: &mut String) {
        if self != Self::Plain {
            prompt.push_str("\n用独占一行的 <roundtable-final> 和 </roundtable-final> 包住完整终稿，标签内严格保持上述格式，不写过程说明。");
        }
    }
    pub(crate) fn extract(self, text: &str, denied: Option<Gap>) -> Result<String> {
        if self != Self::Plain
            && let Some(body) = tagged(text)
        {
            return Ok(body);
        }
        if let Some(gap) = denied {
            return Err(IncompleteReply(gap).into());
        }
        if self == Self::Final
            || self == Self::Verdict && (text.trim().is_empty() || text.contains(BEGIN) || text.contains(END))
        {
            return Err(IncompleteReply(Gap::NoFinal).into());
        }
        rt_infra::ensure!(!text.trim().is_empty(), "空回复");
        Ok(text.trim().into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ProviderRegistry, Request};

    #[test]
    fn contract_is_applied_before_packing_the_prompt() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let registry = ProviderRegistry::at(dir.path().into());
        for id in ["agy", "claude", "codex"] {
            for reply in [ReplyContract::Final, ReplyContract::Verdict, ReplyContract::Plain] {
                let cmd = registry.get(id).unwrap().build_invocation(&Request {
                    reply,
                    prompt: "read".into(),
                    ..Default::default()
                })?;
                let prompt = if id == "agy" {
                    cmd.args.last().unwrap()
                } else {
                    &cmd.stdin
                };
                assert_eq!(
                    prompt.matches(BEGIN).count(),
                    usize::from(reply != ReplyContract::Plain)
                );
            }
        }
        Ok(())
    }

    #[test]
    fn labels_do_not_leak_into_the_domain_parsers() -> Result<()> {
        use ReplyContract::*;
        let raw = r#"{"script":"<roundtable-final>sample</roundtable-final>"}"#;
        assert_eq!(Plain.extract(raw, None)?, raw);
        for bad in ["  ", END, "[OK]</roundtable-final>", "<roundtable-final>[OK]"] {
            assert_eq!(
                Verdict.extract(bad, None).unwrap_err().downcast::<IncompleteReply>()?.0,
                Gap::NoFinal
            );
        }
        assert_eq!(Final.extract(&format!("thinking\n{BEGIN}\n{raw}\n{END}"), None)?, raw);
        for prefix in ["[OK]", "[OK_WITH_NOTES]", "[DISPUTE]"] {
            assert_eq!(Verdict.extract(prefix, None)?, prefix);
            assert_eq!(
                Verdict.extract(&format!("Inspecting...{BEGIN}{prefix}{END}"), None)?,
                prefix
            );
        }
        for bad in [
            "listing files",
            BEGIN,
            "<roundtable-final></roundtable-final>",
            "<roundtable-final><roundtable-final>nested</roundtable-final></roundtable-final>",
        ] {
            assert_eq!(
                Final.extract(bad, None).unwrap_err().downcast::<IncompleteReply>()?.0,
                Gap::NoFinal
            );
        }
        Ok(())
    }
}
