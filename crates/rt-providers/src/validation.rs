use crate::config::{IDS, ProviderConfig};
use regex::Regex;
use rt_infra::{Result, ensure};
use std::sync::LazyLock;
static ID: LazyLock<Regex> = LazyLock::new(|| Regex::new("^[a-z0-9][a-z0-9_-]{1,31}$").unwrap());
static ENV: LazyLock<Regex> = LazyLock::new(|| Regex::new("^[A-Z_][A-Z0-9_]{1,63}$").unwrap());
impl ProviderConfig {
    pub(crate) fn validate(&self, id: &str) -> Result<()> {
        if let Some(url) = &self.base_url {
            let parsed = reqwest::Url::parse(url)?;
            ensure!(
                matches!(parsed.scheme(), "http" | "https")
                    && parsed.username().is_empty()
                    && parsed.password().is_none()
                    && parsed.query().is_none()
                    && parsed.fragment().is_none(),
                "无效的服务地址"
            );
        }

        if !self.custom {
            ensure!(IDS.contains(&id), "未知供应商");
            return Ok(());
        }
        ensure!(
            !IDS.contains(&id)
                && !matches!(id, "orca-session" | "gemini" | "oauth")
                && ID.is_match(id),
            "自定义供应商 ID 无效或已保留"
        );
        ensure!(
            self.label.as_ref().is_some_and(|s| !s.trim().is_empty()),
            "缺少名称"
        );
        match self.kind.as_deref() {
            Some("http") => ensure!(self.base_url.is_some(), "缺少服务地址"),
            Some("cli") => ensure!(
                self.binary_path
                    .as_ref()
                    .is_some_and(|p| !p.trim().is_empty()),
                "缺少程序路径"
            ),
            _ => rt_infra::bail!("入口类型必须为 http 或 cli"),
        }
        ensure!(
            matches!(self.prompt_mode.as_deref(), None | Some("stdin" | "arg")),
            "无效的提示词模式"
        );
        if let Some(key) = self.api_key_env.as_deref() {
            ensure!(
                ENV.is_match(key)
                    && ![
                        "LD_",
                        "DYLD_",
                        "GIT_",
                        "PYTHON",
                        "PERL",
                        "RUBY",
                        "BASH_",
                        "NODE_OPTIONS",
                        "COMPLUS_",
                        "DOTNET_"
                    ]
                    .iter()
                    .any(|prefix| key.starts_with(prefix))
                    && !matches!(
                        key,
                        "PATH"
                            | "HOME"
                            | "SHELL"
                            | "ENV"
                            | "IFS"
                            | "COMSPEC"
                            | "PATHEXT"
                            | "SYSTEMROOT"
                            | "WINDIR"
                            | "ZDOTDIR"
                            | "JAVA_TOOL_OPTIONS"
                            | "_JAVA_OPTIONS"
                            | "JDK_JAVA_OPTIONS"
                    ),
                "不安全的密钥环境变量"
            );
        }
        Ok(())
    }
}
