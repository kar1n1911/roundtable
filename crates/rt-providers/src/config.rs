use rt_infra::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, fs, path::Path};

const FILE: &str = "providers.local.json";
pub const IDS: [&str; 5] = ["claude", "codex", "agy", "local", "chatgpt"];
pub type Configs = BTreeMap<String, ProviderConfig>;

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ProviderConfig {
    pub enabled: bool,
    #[serde(alias = "binary_path")]
    pub binary_path: Option<String>,
    #[serde(alias = "default_model")]
    pub default_model: Option<String>,
    #[serde(alias = "base_url")]
    pub base_url: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
    #[serde(alias = "disabled_models")]
    pub disabled_models: Vec<String>,
}

impl Default for ProviderConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            binary_path: None,
            default_model: None,
            base_url: None,
            api_key: None,
            disabled_models: vec![],
        }
    }
}

pub fn default_model(id: &str) -> &'static str {
    match id {
        "claude" => "claude-opus-5-6",
        "codex" => "gpt-6.3-astra",
        _ => "",
    }
}
impl ProviderConfig {
    pub fn model(&self, id: &str) -> String {
        self.default_model
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| default_model(id).into())
    }
    pub(crate) fn key(&self, id: &str) -> Option<(&'static str, &str)> {
        let name = match id {
            "claude" => "ANTHROPIC_API_KEY",
            "codex" => "OPENAI_API_KEY",
            "agy" => "GEMINI_API_KEY",
            _ => return None,
        };
        Some((name, self.api_key.as_deref()?))
    }
    pub(crate) fn redact(&self, text: String) -> String {
        match self.api_key.as_deref() {
            Some(k) if !k.is_empty() => text.replace(k, "••••"),
            _ => text,
        }
    }
    pub(crate) fn binary(&self, id: &str) -> Option<std::path::PathBuf> {
        rt_infra::platform::resolve_executable(id, self.binary_path.as_deref())
    }
}

pub fn load(dir: &Path) -> Result<Configs> {
    match fs::read(dir.join(FILE)) {
        Ok(data) => serde_json::from_slice(&data)
            .ok()
            .context("providers.local.json 格式无效"),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Configs::new()),
        Err(e) => Err(e.into()),
    }
}
pub fn get(dir: &Path, id: &str) -> Result<ProviderConfig> {
    Ok(load(dir)?.remove(id).unwrap_or_default())
}

pub fn configure(dir: &Path, id: &str, params: &Value) -> Result<ProviderConfig> {
    ensure!(IDS.contains(&id), "未知供应商");
    fs::create_dir_all(dir)?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join(".providers.lock"))?;
    lock.lock()?;
    let mut all = load(dir)?;
    let cfg = all.entry(id.into()).or_default();
    if let Some(v) = params.get("enabled") {
        cfg.enabled = v.as_bool().context("enabled 必须为布尔值")?
    }
    for (field, slot) in [
        ("binaryPath", &mut cfg.binary_path),
        ("defaultModel", &mut cfg.default_model),
        ("baseUrl", &mut cfg.base_url),
    ] {
        if let Some(v) = params.get(field) {
            *slot = if v.is_null() {
                None
            } else {
                Some(v.as_str().context("配置必须为字符串")?.trim().to_owned())
                    .filter(|s| !s.is_empty())
            }
        }
    }
    if let Some(url) = &cfg.base_url {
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
    if params["clearApiKey"] == true {
        cfg.api_key = None
    } else if let Some(k) = params["apiKey"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        ensure!(!k.contains(['\r', '\n', '\0']), "密钥格式无效");
        cfg.api_key = Some(k.into())
    }
    if let Some(v) = params.get("disabledModels") {
        cfg.disabled_models = serde_json::from_value(v.clone())
            .ok()
            .context("模型列表无效")?
    }
    let saved = cfg.clone();
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temp.as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    serde_json::to_writer_pretty(&mut temp, &all)?;
    temp.persist(dir.join(FILE))?;
    Ok(saved)
}
