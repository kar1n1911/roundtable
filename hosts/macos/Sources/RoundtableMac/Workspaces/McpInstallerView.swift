import SwiftUI

/// Registers Roundtable's MCP server with other coding tools. Shown in 成员 and in the settings.
struct McpInstallerView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @State private var updated: [McpTarget]?
    @State private var candidate: McpTarget?
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Heading(tr("外部 IDE MCP 一键接入", "Connect editors via MCP"))
            Hint(
                tr(
                    "接入后可在这些工具里提想法、读结果。批准计划和合并仍只能由你在这里决定。",
                    "Submit ideas and read results in your editor. Only you can approve plans and merge here."))
            Loaded(key: "mcp/\(store.isOnline)", loadingText: tr("正在检测本机的编辑器和命令行…", "Checking editors and CLIs…")) {
                try await store.rpc.mcpTargets(engine: store.supervisor.binary)
            } content: { detected in
                ForEach(updated ?? detected) { target in
                    Divider()
                    HStack {
                        Text(target.label).fontWeight(.medium)
                        Badge(
                            target.installed ? tr("已接入", "Connected") : tr("未接入", "Not connected"),
                            target.installed ? \.good : \.neutral)
                        Text(target.configPath)
                            .font(theme.mono)
                            .foregroundStyle(theme.muted)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Spacer()
                        if !target.installed {
                            Button(tr("一键接入", "Connect")) { candidate = target }.rtButton()
                        }
                    }
                }
            }
            if let failure { Warning(failure) }
        }
        .card()
        .confirmationDialog(
            tr("接入 \(candidate?.label ?? "")？", "Connect \(candidate?.label ?? "")?"),
            isPresented: Binding(get: { candidate != nil }, set: { if !$0 { candidate = nil } }), presenting: candidate
        ) { target in
            Button(tr("写入配置", "Write Configuration")) { install(target) }
        } message: { target in
            Text(
                tr(
                    "把圆桌的 MCP 配置写入 \(target.configPath)。重启该工具后生效。",
                    "Write Roundtable MCP settings to \(target.configPath). Restart the tool to apply."))
        }
    }

    private func install(_ target: McpTarget) {
        failure = nil
        Task {
            do {
                updated = try await store.rpc.installMcp(target: target.id, engine: store.supervisor.binary)
            } catch { failure = error.localizedDescription }
        }
    }
}
