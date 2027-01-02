use super::*;
pub(crate) struct Custom {
    pub id: String,
    pub cfg: config::ProviderConfig,
    pub dir: PathBuf,
}
impl Custom {
    fn build(&self, cfg: &config::ProviderConfig, r: &Request) -> Result<Invocation> {
        ensure!(cfg.enabled, "供应商已停用");
        let mut call = Invocation {
            program: String::new(),
            args: vec![],
            stdin: r.prompt.clone(),
        };
        if cfg.kind.as_deref() == Some("http") {
            call.program = local_http::endpoint(cfg, None, "chat/completions")?;
            return Ok(call);
        }
        call.program = cfg
            .binary(&self.id)
            .context("未安装 CLI")?
            .to_string_lossy()
            .into_owned();
        let model = if r.model.is_empty() {
            cfg.model(&self.id)
        } else {
            r.model.clone()
        };
        let arg = cfg.prompt_mode.as_deref() == Some("arg");
        let mut inserted = false;
        for token in &cfg.args {
            if model.is_empty() && token == "{model}" {
                if call
                    .args
                    .last()
                    .is_some_and(|s| s == "-m" || s == "--model")
                {
                    call.args.pop();
                }
                continue;
            }
            inserted |= token.contains("{prompt}");
            // Substitute only in the template, never in the supplied model or prompt.
            call.args.push(
                token
                    .split("{prompt}")
                    .map(|part| part.replace("{model}", &model))
                    .collect::<Vec<_>>()
                    .join(&r.prompt),
            );
        }
        if arg {
            call.stdin.clear();
            if !inserted {
                call.args.push(r.prompt.clone());
            }
        }
        Ok(call)
    }
}
impl ProviderAdapter for Custom {
    fn config(&self) -> Result<config::ProviderConfig> {
        let cfg = config::get(&self.dir, &self.id)?;
        ensure!(cfg.custom, "供应商已移除");
        Ok(cfg)
    }
    fn metadata(&self) -> ProviderMetadata {
        ProviderMetadata {
            id: self.id.clone(),
            label: self.cfg.label.clone().unwrap_or_default(),
            is_native_cli: self.cfg.kind.as_deref() == Some("cli"),
            default_role: RoleId::Analyst,
            default_effort: EffortMode::Auto,
            base_profile: profile(&self.id),
        }
    }
    fn resolve_company(&self, _: &str) -> CompanyId {
        self.cfg.vendor()
    }
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async move {
            let cfg = self.config()?;
            if !cfg.enabled {
                return Ok(false);
            }
            if cfg.kind.as_deref() == Some("cli") {
                return Ok(cfg.binary(&self.id).is_some()
                    && (cfg.api_key_env.is_none() || cfg.api_key.is_some()));
            }
            Ok(diagnostics::status(&self.dir, &self.id, cfg)
                .await?
                .authenticated)
        })
    }
    fn list_models(&self, _: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async move {
            let cfg = self.config()?;
            if !cfg.enabled {
                return Ok(vec![]);
            }
            let mut ids = if cfg.kind.as_deref() == Some("http") {
                local_http::models(&cfg, None).await?
            } else {
                cfg.merged_models(vec![])
            };
            ids.retain(|m| !cfg.disabled_models.contains(m));
            Ok(ids)
        })
    }
    fn build_invocation(&self, r: &Request) -> Result<Invocation> {
        self.build(&self.config()?, r)
    }
    fn invoke(&self, mut r: Request, cancel: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            let cfg = self.config()?;
            let call = self.build(&cfg, &r)?;
            if cfg.kind.as_deref() == Some("http") {
                r.port = None;
                if r.model.is_empty() {
                    r.model = cfg.model(&self.id);
                }
                return tokio::select! {
                    _=cancel.cancelled()=>bail!("已取消"),
                    out=local_http::invoke(&cfg,&r)=>out.map(|s|cfg.redact(s))
                };
            }
            ensure!(
                cfg.api_key_env.is_none() || cfg.api_key.is_some(),
                "需要配置 API Key"
            );
            let out = rt_infra::process::run_with_env(
                &call.program,
                &call.args,
                &r.cwd,
                &call.stdin,
                Duration::from_secs(600),
                &cancel,
                &r.env(cfg.key(&self.id)),
            )
            .await?;
            if let Some(limit) = limits::cli(&self.id, &out, &r.prompt) {
                return Err(limit.into());
            }
            ensure!(out.status.success(), "CLI 调用失败 {}", out.status);
            let text = String::from_utf8(out.stdout)?;
            ensure!(!text.trim().is_empty(), "空回复");
            Ok(cfg.redact(text.trim().into()))
        })
    }
}
