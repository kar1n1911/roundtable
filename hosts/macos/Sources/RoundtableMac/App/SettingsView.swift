import SwiftUI

struct SettingsView: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        @Bindable var store = store
        TabView(selection: $store.selectedSettingsTab) {
            ProvidersSettingsView()
                .settingsPage()
                .tabItem { Label(tr("模型与 CLI", "Providers"), systemImage: "terminal") }
                .tag(SettingsTab.providers)
            VStack(alignment: .leading, spacing: 14) {
                Heading(tr("界面风格", "Visual Style"), size: 17)
                Hint(tr("也可以在工具栏、「外观」菜单或 ⌘K 命令面板中切换。", "You can also use the toolbar, Appearance menu or ⌘K."))
                StyleGallery()
                AppearanceControls()
            }
            .scrollingSettingsPage()
            .tabItem { Label(tr("外观", "Appearance"), systemImage: "paintpalette") }
            .tag(SettingsTab.appearance)
            SeatsSettingsView()
                .background { CanvasBackground() }
                .tabItem { Label(tr("高级席位", "Advanced Seats"), systemImage: "person.2") }
                .tag(SettingsTab.seats)
            EngineSettings()
                .scrollingSettingsPage()
                .tabItem { Label(tr("引擎", "Engine"), systemImage: "bolt.horizontal") }
                .tag(SettingsTab.engine)
            McpInstallerView()
                .scrollingSettingsPage()
                .tabItem { Label(tr("MCP 接入", "MCP"), systemImage: "puzzlepiece.extension") }
                .tag(SettingsTab.mcp)
        }
        .frame(width: 760, height: 630)
        .overlay(alignment: .top) { ToastView() }
        .confirmation($store.confirmation, in: .settings)
    }
}

extension View {
    fileprivate func settingsPage() -> some View {
        padding(22)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background { CanvasBackground() }
    }

    /// Large text, long paths and errors need more room than the window has.
    fileprivate func scrollingSettingsPage() -> some View {
        ScrollView { padding(22).frame(maxWidth: .infinity, alignment: .topLeading) }
            .background { CanvasBackground() }
    }
}

private struct EngineSettings: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        let supervisor = store.supervisor
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Heading(tr("圆桌引擎", "Roundtable Engine"), size: 17)
                Spacer()
                EngineBadge()
            }
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 18, verticalSpacing: 10) {
                row(tr("地址", "Address"), "127.0.0.1:\(supervisor.port)")
                row(tr("版本", "Version"), supervisor.version.isEmpty ? tr("未知", "Unknown") : supervisor.version)
                row(
                    tr("运行方式", "Connection"),
                    supervisor.ownsEngine
                        ? tr("由本应用启动，退出时停止", "Started here. Stops on quit.")
                        : tr("连接到已在运行的后台", "Using an existing daemon"))
                row(tr("程序位置", "Executable"), supervisor.binary?.path ?? tr("没有找到", "Not found"))
            }
            .card()
            if case .failed(let reason) = supervisor.status { Warning(reason) }
            HStack {
                ActionButton(tr("重新连接", "Reconnect"), symbol: "arrow.clockwise") {
                    try await supervisor.ensureRunning()
                    try await store.loadAll()
                }
                if let binary = supervisor.binary {
                    ActionButton(tr("在访达中显示", "Show in Finder"), symbol: "folder") {
                        NSWorkspace.shared.activateFileViewerSelecting([binary])
                    }
                }
            }
            Hint(
                tr(
                    "端口可用环境变量 ROUNDTABLE_PORT 修改，引擎位置可用 ROUNDTABLE_ENGINE_BIN 指定。端口被其他程序占用时，会自动换用空闲端口。",
                    "Set ROUNDTABLE_PORT to change the port or ROUNDTABLE_ENGINE_BIN to select an engine. If the port is busy, the app picks a free one."
                ))
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        GridRow {
            Text(label).foregroundStyle(theme.muted)
            Text(value).font(theme.mono).textSelection(.enabled).lineLimit(2).truncationMode(.middle)
        }
    }
}
