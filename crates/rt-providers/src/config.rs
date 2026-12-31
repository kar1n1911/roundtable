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
    pub custom: bool,
    pub label: Option<String>,
    pub company: Option<String>,
    pub kind: Option<String>,
    pub args: Vec<String>,
    #[serde(alias = "prompt_mode")]
    pub prompt_mode: Option<String>,
    #[serde(alias = "api_key_env")]
    pub api_key_env: Option<String>,
    #[serde(alias = "custom_models")]
    pub custom_models: Vec<String>,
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
            custom: false,
            label: None,
            company: None,
            kind: None,
            args: vec![],
            prompt_mode: None,
            api_key_env: None,
            custom_models: vec![],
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
    pub(crate) fn key(&self, id: &str) -> Option<(&str, &str)> {
        let name = match id {
            "claude" => "ANTHROPIC_API_KEY",
            "codex" => "OPENAI_API_KEY",
            "agy" => "GEMINI_API_KEY",
            _ if self.custom => self.api_key_env.as_deref()?,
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
        if self.custom {
            let path = self.binary_path.as_deref()?;
            if !path.contains(['/', '\\']) {
                return rt_infra::platform::executable(path);
            }
        }
        rt_infra::platform::resolve_executable(id, self.binary_path.as_deref())
    }
}

pub fn load(dir: &Path) -> Result<Configs> {
    match fs::read(dir.join(FILE)) {
        Ok(data) => {
            let configs: Configs = serde_json::from_slice(&data)
                .ok()
                .context("providers.local.json 格式无效")?;
            for (id, cfg) in &configs {
                cfg.validate(id)?;
            }
            Ok(configs)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Configs::new()),
        Err(e) => Err(e.into()),
    }
}
pub fn get(dir: &Path, id: &str) -> Result<ProviderConfig> {
    Ok(load(dir)?.remove(id).unwrap_or_default())
}

fn update<T>(dir: &Path, change: impl FnOnce(&mut Configs) -> Result<T>) -> Result<T> {
    static WRITER: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _writer = WRITER.lock();
    fs::create_dir_all(dir)?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join(".providers.lock"))?;
    lock.lock()?;
    let mut all = load(dir)?;
    let saved = change(&mut all)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temp.as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    serde_json::to_writer_pretty(&mut temp, &all)?;
    temp.persist(dir.join(FILE))?;
    crate::status_cache::invalidate(dir);
    Ok(saved)
}

pub fn remove(dir: &Path, id: &str) -> Result<()> {
    update(dir, |all| {
        ensure!(
            all.get(id).is_some_and(|c| c.custom),
            "只能删除自定义供应商"
        );
        all.remove(id);
        Ok(())
    })
}
pub fn configure(dir: &Path, id: &str, params: &Value) -> Result<ProviderConfig> {
    update(dir, |all| {
        let cfg = all.entry(id.into()).or_default();
        if params["custom"] == true {
            cfg.custom = true;
        }
        if let Some(v) = params.get("enabled") {
            cfg.enabled = v.as_bool().context("enabled 必须为布尔值")?
        }
        for (field, slot) in [
            ("label", &mut cfg.label),
            ("company", &mut cfg.company),
            ("kind", &mut cfg.kind),
            ("promptMode", &mut cfg.prompt_mode),
            ("apiKeyEnv", &mut cfg.api_key_env),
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

        for (name, slot) in [
            ("args", &mut cfg.args),
            ("customModels", &mut cfg.custom_models),
        ] {
            if let Some(v) = params.get(name) {
                *slot = serde_json::from_value(v.clone())
                    .ok()
                    .context("需要字符串数组")?;
            }
        }
        cfg.validate(id)?;
        Ok(cfg.clone())
    })
}
impl ProviderConfig {
    pub fn vendor(&self) -> crate::CompanyId {
        use crate::CompanyId::*;
        let name = self.company.as_deref().unwrap_or("Custom");
        match name.to_ascii_lowercase().as_str() {
            "openai" => OpenAi,
            "anthropic" => Anthropic,
            "google" => Google,
            "local" => Local,
            _ => Other(name.into()),
        }
    }
    pub(crate) fn merged_models(&self, remote: Vec<String>) -> Vec<String> {
        let mut ids = Vec::new();
        let include_default = remote.is_empty() || self.kind.as_deref() == Some("cli");
        let fallback = self.default_model.iter().filter(|_| include_default);
        let mut seen = std::collections::HashSet::new();
        for id in remote.iter().chain(&self.custom_models).chain(fallback) {
            if !id.trim().is_empty() && seen.insert(id) {
                ids.push(id.clone())
            }
        }
        ids
    }
}

pub fn company(configs: &Configs, runtime: &str, model: &str) -> crate::CompanyId {
    configs
        .get(runtime)
        .filter(|c| c.custom)
        .map_or_else(|| crate::company(runtime, model), ProviderConfig::vendor)
}
