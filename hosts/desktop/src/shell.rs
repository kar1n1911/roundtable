//! Tauri bootstrap: window, IPC commands, tray menu and notifications.

use crate::editor::{self, OpenFileRequest};
use crate::tray::TraySummary;
use crate::{AnyError, current_summary};
use rt_server::{AppService, ServerEvent, http_rpc};
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::{App, AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, Wry};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::broadcast::error::RecvError;
use tokio::time::timeout;

const MAIN_WINDOW: &str = "main";
const TRAY_ID: &str = "main";
const OPEN_ITEM: &str = "open";
const QUIT_ITEM: &str = "quit";
/// Tauri event names cannot contain the dot of `room.updated`.
const ROOM_UPDATED_EVENT: &str = "room-updated";
const DEFAULT_DAEMON_PORT: u16 = 4317;
const PROBE_TIMEOUT: Duration = Duration::from_millis(500);
const TRAY_REFRESH: Duration = Duration::from_secs(15);

type StatusItems = [MenuItem<Wry>; 3];

#[tauri::command]
fn desktop_info() -> Value {
    json!({ "version": env!("CARGO_PKG_VERSION") })
}

#[tauri::command]
async fn rpc(
    service: State<'_, AppService>,
    method: String,
    params: Value,
) -> Result<Value, String> {
    let service = service.inner().clone();
    service
        .rpc(&method, params)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_in_editor(request: OpenFileRequest) -> Result<(), String> {
    editor::open(&request)
}

fn daemon_port() -> u16 {
    std::env::var("ROUNDTABLE_PORT")
        .ok()
        .and_then(|port| port.parse().ok())
        .unwrap_or(DEFAULT_DAEMON_PORT)
}

/// True when a Roundtable daemon answers on the port, not just any local server.
fn daemon_is_running(port: u16) -> bool {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let Ok(mut stream) = TcpStream::connect_timeout(&address, PROBE_TIMEOUT) else {
        return false;
    };
    let request =
        format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    let mut response = String::new();
    let answered = stream.set_read_timeout(Some(PROBE_TIMEOUT)).is_ok()
        && stream.write_all(request.as_bytes()).is_ok()
        && stream.read_to_string(&mut response).is_ok();
    answered && response.starts_with("HTTP/1.1 200") && response.contains("\"online\":true")
}

/// One engine per data directory. A running daemon owns the studies in progress, so the window
/// shows its page. Otherwise this process becomes the daemon, which takes the engine's lease and
/// lets Orca and the web page join in.
fn create_window(app: &App, service: &AppService) -> Result<(), AnyError> {
    let mut config = app.config().app.windows[0].clone();
    let port = daemon_port();
    if daemon_is_running(port) {
        config.url = WebviewUrl::External(format!("http://127.0.0.1:{port}/").parse()?);
    } else {
        tauri::async_runtime::spawn(serve_other_hosts(service.clone(), port));
    }
    WebviewWindowBuilder::from_config(app.handle(), &config)?.build()?;
    Ok(())
}

/// The window itself uses IPC, so it keeps working if the port is taken by another program.
async fn serve_other_hosts(service: AppService, port: u16) {
    if let Err(error) = http_rpc::serve(service, port, None).await {
        eprintln!("本机服务未启动，其他入口暂时无法连接：{error}");
    }
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn create_tray_menu(app: &App, summary: &TraySummary) -> Result<StatusItems, AnyError> {
    let [studies, plans, quota] = summary.menu_lines();
    let status_item = |text: String| MenuItem::new(app, text, false, None::<&str>);
    let items = [
        status_item(studies)?,
        status_item(plans)?,
        status_item(quota)?,
    ];
    let open = MenuItem::with_id(app, OPEN_ITEM, "打开圆桌", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ITEM, "退出", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&items[0], &items[1], &items[2], &separator, &open, &quit],
    )?;
    let tray = app.tray_by_id(TRAY_ID).ok_or("托盘图标未创建")?;
    tray.set_menu(Some(menu))?;
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        OPEN_ITEM => show_window(app),
        QUIT_ITEM => app.exit(0),
        _ => {}
    });
    Ok(items)
}

fn announce_draft(app: &AppHandle) {
    let notification = app.notification().builder();
    let _ = notification
        .title("圆桌")
        .body("有新的计划草案等待批准")
        .show();
}

/// Forwards engine events to the page and keeps the tray text current.
async fn follow_events(
    app: AppHandle,
    service: AppService,
    items: StatusItems,
    mut summary: TraySummary,
) {
    let mut events = service.subscribe();
    loop {
        let updated_room = match timeout(TRAY_REFRESH, events.recv()).await {
            Ok(Ok(ServerEvent::RoomUpdated { room })) => Some(room),
            // Events were dropped; refreshing the open room catches up.
            Ok(Err(RecvError::Lagged(_))) => Some(service.current()),
            Ok(Err(RecvError::Closed)) => return,
            // A separate daemon changes the shared data without sending events here.
            Err(_) => None,
        };
        if let Some(room) = updated_room {
            let _ = app.emit(ROOM_UPDATED_EVENT, json!({ "room": room }));
        }
        let next = current_summary(&service);
        if next == summary {
            continue;
        }
        for (item, text) in items.iter().zip(next.menu_lines()) {
            let _ = item.set_text(text);
        }
        if next.plans_awaiting_approval > summary.plans_awaiting_approval {
            announce_draft(&app);
        }
        summary = next;
    }
}

pub fn run(service: AppService) -> Result<(), AnyError> {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(service.clone())
        .invoke_handler(tauri::generate_handler![desktop_info, rpc, open_in_editor])
        .setup(move |app| {
            create_window(app, &service)?;
            let summary = current_summary(&service);
            let items = create_tray_menu(app, &summary)?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(follow_events(handle, service, items, summary));
            Ok(())
        })
        .on_window_event(|window, event| {
            // Studies run in this process. Closing the window keeps them going in the tray.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())?
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if matches!(_event, tauri::RunEvent::Reopen { .. }) {
                show_window(_app);
            }
        });
    Ok(())
}
