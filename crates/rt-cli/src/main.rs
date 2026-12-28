mod demo;
use anyhow::Result;
use clap::{Args, Parser, Subcommand};
use demo::DemoOptions;
use rt_server::{AppService, http_rpc, mcp_stdio};
use serde_json::{Value, json};
use std::path::PathBuf;
#[derive(Parser)]
#[command(name = "roundtable", version)]
struct Cli {
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,
    #[command(subcommand)]
    command: Action,
}
#[derive(Subcommand)]
enum Action {
    /// Converge independent proposals into one reviewed document.
    #[command(name = "converge", visible_alias = "demo")]
    Demo(DemoOptions),
    Status,
    Serve(WebOptions),
    Web(WebOptions),
    Mcp,
    Providers,
    Templates,
    Reports {
        room: String,
        round: Option<String>,
    },
}
#[derive(Args)]
struct WebOptions {
    #[arg(long, default_value_t = 4317)]
    port: u16,
    #[arg(long)]
    ui_dir: Option<PathBuf>,
    #[arg(long)]
    open: bool,
}
#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let data_dir = || match &cli.data_dir {
        Some(dir) => Ok(dir.clone()),
        None => rt_infra::data_dir::data_dir(),
    };
    let result = match cli.command {
        Action::Demo(options) => return demo::run(options, data_dir()?).await,
        Action::Templates => json!(rt_server::presets()?),
        Action::Reports { room, round } => {
            json!(rt_infra::RoomsRepo::open(&data_dir()?)?.list_reports(&room, round.as_deref())?)
        }
        Action::Mcp => return mcp_stdio::run(AppService::open(&data_dir()?)?).await,
        Action::Serve(options) | Action::Web(options) => {
            return serve(AppService::open(&data_dir()?)?, options).await;
        }
        Action::Providers => {
            AppService::open(&data_dir()?)?
                .rpc("providers.list", Value::Null)
                .await?
        }
        Action::Status => {
            let dir = data_dir()?;
            let state = rt_infra::StateRepo::open(&dir)?;
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_millis() as i64;
            json!({"version":env!("CARGO_PKG_VERSION"),"dataDir":dir,"online":state.lease()?.is_some_and(|lease|lease.expires_ms>now),"rooms":state.rooms()?})
        }
    };
    println!("{}", serde_json::to_string_pretty(&result)?);
    Ok(())
}
async fn serve(app: AppService, options: WebOptions) -> Result<()> {
    let listener = bind(options.port, options.open).await?;
    http_rpc::listen(
        listener,
        app,
        options.ui_dir.unwrap_or_else(|| "dist/ui".into()),
    )
    .await
}
async fn bind(port: u16, open: bool) -> Result<tokio::net::TcpListener> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let url = format!("http://{}", listener.local_addr()?);
    eprintln!("{url}");
    if open {
        let launcher = if cfg!(target_os = "macos") {
            "open"
        } else if cfg!(windows) {
            "explorer.exe"
        } else {
            "xdg-open"
        };
        tokio::process::Command::new(launcher).arg(&url).spawn()?;
    }
    Ok(listener)
}
#[test]
fn commands() {
    for command in [
        "demo",
        "status",
        "serve",
        "web",
        "mcp",
        "providers",
        "templates",
    ] {
        assert!(Cli::try_parse_from(["roundtable", command, "--data-dir", "tmp"]).is_ok());
    }
    assert!(Cli::try_parse_from(["roundtable", "reports", "main", "round"]).is_ok());
    assert!(Cli::try_parse_from(["roundtable", "web", "--port", "0", "--open"]).is_ok());
}
