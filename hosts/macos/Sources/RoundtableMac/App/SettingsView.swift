import SwiftUI

struct SettingsView: View {
    var body: some View {
        TabView {
            VStack(alignment: .leading, spacing: 14) {
                Heading("界面风格", size: 17)
                Hint("也可以在工具栏、「风格」菜单或 ⌘K 命令面板中切换。")
                StyleGallery()
            }
            .settingsPage()
            .tabItem { Label("外观", systemImage: "paintpalette") }
            EngineSettings()
                .settingsPage()
                .tabItem { Label("引擎", systemImage: "bolt.horizontal") }
            McpInstallerView()
                .settingsPage()
                .tabItem { Label("接入", systemImage: "puzzlepiece.extension") }
        }
        .frame(width: 580, height: 480)
    }
}

extension View {
    fileprivate func settingsPage() -> some View {
        padding(22)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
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
                Heading("圆桌引擎", size: 17)
                Spacer()
                EngineBadge()
            }
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 18, verticalSpacing: 10) {
                row("地址", "127.0.0.1:\(supervisor.port)")
                row("版本", supervisor.version.isEmpty ? "未知" : supervisor.version)
                row("运行方式", supervisor.ownsEngine ? "由本应用启动，退出时停止" : "连接到已在运行的后台")
                row("程序位置", supervisor.binary?.path ?? "没有找到")
            }
            .card()
            if case .failed(let reason) = supervisor.status { Warning(reason) }
            HStack {
                ActionButton("重新连接", symbol: "arrow.clockwise") {
                    try await supervisor.ensureRunning()
                    try await store.loadAll()
                }
                if let binary = supervisor.binary {
                    ActionButton("在访达中显示", symbol: "folder") {
                        NSWorkspace.shared.activateFileViewerSelecting([binary])
                    }
                }
            }
            Hint("端口可用环境变量 ROUNDTABLE_PORT 修改，引擎位置可用 ROUNDTABLE_ENGINE_BIN 指定。端口被其他程序占用时，会自动换用空闲端口。")
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        GridRow {
            Text(label).foregroundStyle(theme.muted)
            Text(value).font(theme.mono).textSelection(.enabled).lineLimit(2).truncationMode(.middle)
        }
    }
}
