use anyhow::{Result, ensure};
use rt_control::{ControlPlane, MockExecutor, ProviderExecutor, RunRequest};
use rt_providers::ProviderRegistry;
use std::{path::PathBuf, sync::Arc};

#[derive(clap::Args)]
pub struct DemoOptions {
    #[arg(long, conflicts_with = "web")]
    goal: Option<String>,
    #[arg(long, default_value = "main")]
    room: String,
    #[arg(long)]
    cwd: Option<PathBuf>,
    #[arg(long, value_delimiter = ',')]
    nodes: Option<Vec<String>>,
    #[arg(long)]
    web: bool,
    #[arg(long, default_value_t = 4318)]
    port: u16,
    #[arg(long, default_value = "dist/ui")]
    ui_dir: PathBuf,
    #[arg(long, requires = "web")]
    open: bool,
}

pub async fn run(options: DemoOptions, dir: PathBuf) -> Result<()> {
    if options.web {
        let app = rt_server::AppService::open(&dir)?;
        let listener = super::bind(options.port, options.open).await?;
        return rt_server::http_rpc::listen(listener, app, options.ui_dir).await;
    }
    let dry = options.goal.is_none();
    let temporary;
    let mut plane = if dry {
        eprintln!("离线演示，使用固定样本，不调用模型");
        temporary = tempfile::tempdir()?;
        ControlPlane::new(temporary.path().into(), Arc::new(MockExecutor))
    } else {
        let ledger = Arc::new(rt_infra::StateRepo::open(&dir)?);
        let providers = ProviderRegistry::at(dir.clone()).with_ledger(ledger);
        ControlPlane::new(dir.clone(), Arc::new(ProviderExecutor(providers)))
    };
    plane = plane.for_room(&options.room, Arc::new(|_| {}))?;
    if !dry {
        let state = rt_infra::StateRepo::open(&dir)?;
        let providers = ProviderRegistry::at(dir.clone());
        plane.settings.members = state.load_members(&options.room)?;
        plane
            .settings
            .members
            .retain(|m| providers.get(&m.runtime).is_some());
        plane.settings.project = state.get_project_path(&options.room)?.map(Into::into);
        plane.settings.permission = state.get_room_permission(&options.room)?;
    }
    plane.defaults = options.nodes;
    plane.cwd = options.cwd;
    plane.verbose = true;
    let plane = Arc::new(plane);
    let run = plane.start(RunRequest {
        goal: options
            .goal
            .unwrap_or_else(|| "如何验证缓存的延迟收益？".into()),
        ..Default::default()
    })?;
    if !dry {
        eprintln!(
            "{}",
            dir.join("control-runs")
                .join(&options.room)
                .join(format!("{}.json", run.run_id))
                .display()
        )
    }
    let result = tokio::select! {
        r=plane.wait(&run.run_id)=>r?,
        _=tokio::signal::ctrl_c()=>plane.cancel().await?,
    };
    ensure!(
        result.charter.status.phase == "Completed",
        "运行失败，详见事件记录"
    );
    let delivery = result.delivery.status;
    println!(
        "{} · {} 项成果 · {} 次交叉审阅\n{}\n\n{}",
        result.charter.spec.title,
        result.work_items.len(),
        result.rfc.status.critiques.len(),
        delivery.executive_summary,
        delivery.unified_markdown
    );
    Ok(())
}
