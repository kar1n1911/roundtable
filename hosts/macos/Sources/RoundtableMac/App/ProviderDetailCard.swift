import SwiftUI

struct ProviderDetailCard: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    let status: ProviderStatus
    @Binding var expanded: Bool
    @State private var testing = false
    @State private var result: ProviderTestResult?
    @State private var failure: String?
    @State private var copied = false

    var body: some View {
        let resting = store.restingAccounts.filter { $0.belongs(to: status.id) }
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Button { expanded.toggle() } label: {
                    HStack(spacing: 9) {
                        Image(systemName: expanded ? "chevron.down" : "chevron.right").frame(width: 12)
                        Circle().fill(dot).frame(width: 9, height: 9)
                        VStack(alignment: .leading, spacing: 5) {
                            HStack {
                                Heading(status.label, size: 15)
                                Badge(status.company)
                                if status.isCustom { Badge(tr("自定义", "Custom"), \.info) }
                                if !status.connected { Badge(status.stateLabel, status.enabled ? \.warn : \.neutral) }
                            }
                            if !resting.isEmpty {
                                FlowLayout(spacing: 5) {
                                    ForEach(resting) { Badge($0.label, $0.billing ? \.warn : \.neutral) }
                                }
                            }
                            if status.connected {
                                FlowLayout(spacing: 5) {
                                    if let auth = status.authMethod { Badge(auth, \.good) }
                                    if let account = status.account { Hint(account) }
                                    if let version = status.version { Hint(version) }
                                    Hint(tr("\(status.models.count) 个模型", "\(status.models.count) models"))
                                }
                            }
                        }
                        Spacer()
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain)
                if testing { ProgressView().controlSize(.small) }
                if status.installed && status.enabled {
                    Button(tr("测试连接", "Test Connection"), action: test)
                        .rtButton(.secondary)
                        .disabled(testing || store.savingProviders.contains(status.id))
                        .help(tr("使用已保存的模型发送简短请求，可能消耗额度", "Send a short request with the saved model. May use quota."))
                }
            }
            if let failure { Warning(failure) }
            if let result {
                VStack(alignment: .leading, spacing: 4) {
                    Text("✓ \(tr("正常", "OK")) · \(result.latencyMs) ms · \(result.model)")
                    Text(result.reply).textSelection(.enabled)
                }.foregroundStyle(theme.good.ink).font(theme.small)
            }
            if expanded {
                Divider()
                diagnostics
                Divider()
                ProviderEditor(status: status).disabled(testing)
            }
        }.card()
        .onChange(of: status) { result = nil; failure = nil }
    }

    private var dot: Color {
        status.connected ? .green : status.enabled ? .orange : .gray
    }

    private func test() {
        testing = true
        result = nil
        failure = nil
        Task {
            defer { testing = false }
            do {
                let response = try await store.testProvider(id: status.id, model: nil)
                if response.ok { result = response }
                else { failure = response.error ?? tr("连接失败", "Connection failed") }
            } catch { failure = error.localizedDescription }
        }
    }

    @ViewBuilder private var diagnostics: some View {
        Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 7) {
            if let path = status.binaryPath {
                GridRow {
                    Hint(tr("程序路径", "Binary Path"))
                    HStack {
                        Text(path).font(theme.mono).textSelection(.enabled)
                        if FileManager.default.fileExists(atPath: path) {
                            Button(tr("在访达中显示", "Show in Finder")) {
                                NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
                            }.rtButton(.ghost)
                        }
                    }
                }
            }
            row(tr("CLI 版本", "CLI Version"), status.version)
            row(tr("认证方式", "Auth Method"), status.authMethod)
            row(tr("账号", "Account"), status.account)
            row(tr("登录到期", "Login Expiry"), status.expiresAt)
            row(tr("服务地址", "Endpoint"), status.endpoint)
        }
        if !status.connected, let message = status.diagnostic { Warning(message) }
        if !status.installed || status.kind == "http" {
            Text(status.installHint).font(theme.mono).textSelection(.enabled)
        }
        if let command = status.loginCommand {
            HStack {
                Text(command).font(theme.mono).textSelection(.enabled)
                Spacer()
                Button(copied ? tr("已复制", "Copied") : tr("复制登录命令", "Copy Command")) {
                    FilePanels.copy(command)
                    copied = true
                }.rtButton(.ghost)
                Button(tr("在终端中登录", "Sign In in Terminal")) {
                    FilePanels.copy(command)
                    copied = true
                    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Terminal") {
                        NSWorkspace.shared.openApplication(at: url, configuration: .init())
                    }
                }.rtButton(.secondary)
            }
            Hint(tr("打开终端后粘贴命令并运行，登录后点「重新检测」。",
                    "Paste and run the command in Terminal, then click Refresh after signing in."))
        }
    }

    @ViewBuilder private func row(_ label: String, _ value: String?) -> some View {
        if let value {
            GridRow {
                Hint(label)
                Text(value).font(theme.small).textSelection(.enabled)
            }
        }
    }
}
