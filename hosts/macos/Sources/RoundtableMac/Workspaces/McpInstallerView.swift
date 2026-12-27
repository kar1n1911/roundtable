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
            Heading("外部 IDE MCP 一键接入")
            Hint("接入后可在这些工具里提想法、读结果。批准计划和合并仍只能由你在这里决定。")
            Loaded(key: "mcp/\(store.isOnline)", loadingText: "正在检测本机的编辑器和命令行…") {
                try await store.rpc.mcpTargets(engine: store.supervisor.binary)
            } content: { detected in
                ForEach(updated ?? detected) { target in
                    Divider()
                    HStack {
                        Text(target.label).fontWeight(.medium)
                        Badge(target.installed ? "已接入" : "未接入", target.installed ? \.good : \.neutral)
                        Text(target.configPath)
                            .font(theme.mono)
                            .foregroundStyle(theme.muted)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Spacer()
                        if !target.installed {
                            Button("一键接入") { candidate = target }.rtButton()
                        }
                    }
                }
            }
            if let failure { Warning(failure) }
        }
        .card()
        .confirmationDialog(
            "接入 \(candidate?.label ?? "")？",
            isPresented: Binding(get: { candidate != nil }, set: { if !$0 { candidate = nil } }), presenting: candidate
        ) { target in
            Button("写入配置") { install(target) }
        } message: { target in
            Text("把圆桌的 MCP 配置写入 \(target.configPath)。重启该工具后生效。")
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
