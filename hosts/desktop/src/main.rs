//! Roundtable desktop app. All behaviour lives in `rt_server::AppService`; this crate adds a
//! window, a tray icon and the external editor launcher.

#![cfg_attr(
    all(feature = "desktop-shell", not(debug_assertions)),
    windows_subsystem = "windows"
)]

#[cfg_attr(not(feature = "desktop-shell"), allow(dead_code))]
mod editor;
#[cfg(feature = "desktop-shell")]
mod shell;
mod tray;

use rt_protocol::RoomSnapshot;
use rt_server::AppService;
use tray::TraySummary;

type AnyError = Box<dyn std::error::Error>;

#[derive(Debug, PartialEq)]
enum Mode {
    Desktop,
    Mcp,
    Status,
}

fn options(
    args: impl IntoIterator<Item = std::ffi::OsString>,
) -> Result<(Mode, Option<std::path::PathBuf>), AnyError> {
    let mut args = args.into_iter();
    let mut mode = Mode::Desktop;
    let mut directory = None;
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("mcp") if mode == Mode::Desktop => mode = Mode::Mcp,
            Some("status") if mode == Mode::Desktop => mode = Mode::Status,
            Some("--data-dir") if directory.is_none() => {
                let path = args
                    .next()
                    .filter(|value| !value.is_empty())
                    .ok_or("缺少数据目录")?;
                directory = Some(path.into());
            }
            Some(value) if value.starts_with("-psn_") => {}
            _ => return Err("用法 roundtable-desktop [mcp | status] [--data-dir <dir>]".into()),
        }
    }
    Ok((mode, directory))
}

fn main() -> Result<(), AnyError> {
    let (mode, directory) = options(std::env::args_os().skip(1))?;
    let directory = match directory {
        Some(path) => path,
        None => rt_infra::data_dir::data_dir()?,
    };
    let service = AppService::open(&directory)?;
    match mode {
        Mode::Desktop => run(service),
        Mode::Mcp => {
            tokio::runtime::Runtime::new()?.block_on(rt_server::mcp_stdio::run(service))?;
            Ok(())
        }
        Mode::Status => {
            print_summary(&service);
            Ok(())
        }
    }
}

fn print_summary(service: &AppService) {
    for line in current_summary(service).menu_lines() {
        println!("{line}");
    }
}

#[cfg(feature = "desktop-shell")]
fn run(service: AppService) -> Result<(), AnyError> {
    shell::run(service)
}

/// Without the shell feature, prints what the tray would show.
#[cfg(not(feature = "desktop-shell"))]
fn run(service: AppService) -> Result<(), AnyError> {
    print_summary(&service);
    println!("桌面窗口需要用 --features desktop-shell 构建。");
    Ok(())
}

/// A room that cannot be read is left out, so one damaged record does not blank the tray.
fn current_summary(service: &AppService) -> TraySummary {
    let snapshots: Vec<RoomSnapshot> = room_ids(service)
        .iter()
        .filter_map(|room| service.snapshot(room, 0).ok())
        .collect();
    TraySummary::from_snapshots(&snapshots, chrono::Utc::now().timestamp_millis())
}

fn room_ids(service: &AppService) -> Vec<String> {
    let listing = service.rooms().unwrap_or_default();
    let rooms = listing["rooms"].as_array().cloned().unwrap_or_default();
    rooms
        .iter()
        .filter_map(|entry| entry["room"].as_str().map(str::to_owned))
        .collect()
}
