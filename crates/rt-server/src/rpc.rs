use crate::{AppService, config};
use anyhow::{Context, Result, bail};
use rt_research::workflows;
use serde_json::{Value, json};
pub(crate) fn field<'a>(params: &'a Value, name: &str) -> Result<&'a str> {
    params[name]
        .as_str()
        .filter(|value| !value.trim().is_empty())
        .with_context(|| format!("缺少 {name}"))
}
impl AppService {
    pub async fn rpc(&self, method: &str, params: Value) -> Result<Value> {
        let room = params["room"].as_str().unwrap_or("main");
        match method {
            method if method.starts_with("control.") => self.control_rpc(room, method, true, &params).await,
            "studio.command" => {
                let source = params["payload"]["source_run_id"].as_str().map(str::to_owned);
                Ok(json!(
                    self.ui_command(serde_json::from_value(params)?, source.as_deref())
                        .await?
                ))
            }
            "materials.extract" => {
                let paths = serde_json::from_value(params["paths"].clone())?;
                tokio::task::spawn_blocking(move || extract_materials(paths)).await?
            }
            "templates.presets" => team_presets(),
            "studio.rooms" => self.rooms(),
            "studio.history" => self.history(room),
            "studio.report" => Ok(
                json!({"documents":self.board.read_report_stage(room,field(&params,"round")?,field(&params,"phase")?)?.documents}),
            ),
            method if method.starts_with("quota.") => self.quota_rpc(method, params).await,
            "providers.status" => {
                let force = params["force"].as_bool().unwrap_or(false);
                let statuses = rt_providers::diagnostics::statuses_cached(&self.data_dir, force).await?;
                Ok(json!({"providers":statuses}))
            }
            "providers.configure" => {
                let id = field(&params, "id")?;
                let cfg = rt_providers::config::configure(&self.data_dir, id, &params)?;
                // A new key can belong to another account.
                if params.get("apiKey").is_some() || params["clearApiKey"] == true {
                    self.state.clear_quota(id)?;
                }
                let status = rt_providers::diagnostics::status(&self.data_dir, id, cfg).await?;
                Ok(json!({"provider":status}))
            }
            "providers.remove" => {
                rt_providers::config::remove(&self.data_dir, field(&params, "id")?)?;
                let providers = rt_providers::diagnostics::statuses(&self.data_dir).await?;
                Ok(json!({"ok":true,"providers":providers}))
            }
            "providers.test" => {
                let id = field(&params, "id")?;
                Ok(json!(
                    rt_providers::live_test::test(&self.providers, id, params["model"].as_str()).await
                ))
            }
            "providers.list" => Ok(self.provider_list()),
            "providers.models" => {
                let id = field(&params, "provider")?;
                let adapter = self.providers.get(id).context("未知供应商")?;
                let port = serde_json::from_value(params["port"].clone())?;
                let ids = adapter.list_models(port).await?;
                let source = if ids.is_empty() {
                    "使用 CLI 默认模型或手动输入"
                } else {
                    id
                };
                Ok(json!({"ids":ids,"source":source,"efforts":{}}))
            }
            "workflows.list" => Ok(json!({"items":workflows::list(&self.state,room)?})),
            "workflows.save" | "workflows.delete" => {
                let _lock = self.room_lock(room).lock_owned().await;
                if method == "workflows.save" {
                    workflows::save(
                        &self.state,
                        room,
                        serde_json::from_value(params["workflow"].clone())?,
                    )?;
                }
                if method == "workflows.delete" {
                    workflows::delete(&self.state, room, field(&params, "id")?)?;
                }
                self.notify(room);
                Ok(json!({"items":workflows::list(&self.state,room)?}))
            }
            "plan.diff" => self.diff(room).await,
            "mcp.targets" | "mcp.install" => {
                let _lock = if method == "mcp.install" {
                    Some(self.installs.lock().await)
                } else {
                    None
                };
                let target = if method == "mcp.install" {
                    Some(field(&params, "target")?)
                } else {
                    None
                };
                let binary = if target.is_some() {
                    serde_json::from_value(params["binaryPath"].clone())?
                } else {
                    None
                };
                config::targets(&rt_infra::data_dir::home()?, target, binary)
            }
            _ => bail!("未知方法 {method}"),
        }
    }
    fn history(&self, room: &str) -> Result<Value> {
        let mut items: Vec<Value> = vec![];
        for report in self.board.list_reports(room, None)? {
            if let Some(item) = items.iter_mut().find(|item| item["round"] == report.round) {
                item["phases"].as_array_mut().unwrap().push(json!(report.phase));
            } else {
                items.push(json!({"round":report.round,"question":report.question,"phases":[report.phase],"source":report.source}));
            }
        }
        items.reverse();
        Ok(json!({"items":items}))
    }
}

impl AppService {
    fn provider_list(&self) -> Value {
        let providers = self
            .providers
            .iter()
            .map(|provider| {
                let mut info = json!(provider.metadata());
                info["company"] = json!(provider.resolve_company(""));
                info
            })
            .collect::<Vec<_>>();
        json!({"providers":providers})
    }
}

fn team_presets() -> Result<Value> {
    let mut presets = Vec::new();
    for preset in rt_team::templates::presets()? {
        let mut item = serde_json::to_value(&preset)?;
        item["json"] = Value::String(preset.export()?);
        presets.push(item);
    }
    Ok(json!({"presets": presets}))
}

fn extract_materials(paths: Vec<std::path::PathBuf>) -> Result<Value> {
    anyhow::ensure!(paths.len() <= 6, "最多添加 6 份材料");
    let mut materials = Vec::with_capacity(paths.len());
    for path in paths {
        anyhow::ensure!(path.is_absolute(), "材料必须使用绝对路径");
        let material = rt_infra::documents::read_material(&path)?;
        let name = &material.name;
        anyhow::ensure!(
            !name.trim().is_empty()
                && name.encode_utf16().count() <= 180
                && !name.contains(['/', '\\'])
                && !name.chars().any(char::is_control)
                && !material.text.trim().is_empty(),
            "材料名称或内容无效"
        );
        materials.push(material);
    }

    // Match the research input budget, including escaped characters and file names.
    let mut files = std::collections::BTreeMap::new();
    for material in &materials {
        anyhow::ensure!(files.insert(&material.name, &material.text).is_none(), "材料重名");
    }
    anyhow::ensure!(
        serde_json::to_vec(&files)?.len() <= 192 * 1024,
        "材料合计超过 192 KiB"
    );
    Ok(json!({"materials": materials}))
}
