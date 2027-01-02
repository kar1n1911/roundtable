import SwiftUI

struct ProviderLink: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var compact = false

    var body: some View {
        let active = store.providerStatuses.filter(\.connected)
        let manage = tr("管理 CLI 接入", "Manage Providers")
        let details = active.map { provider in
            [provider.label, provider.authMethod, provider.version].compactMap { $0 }.joined(separator: " · ")
        }
        SettingsTabButton(tab: .providers) {
            HStack(spacing: 6) {
                if store.isProbingProviders {
                    ProgressView().controlSize(.mini)
                } else {
                    Circle().fill(active.isEmpty ? Color.orange : .green).frame(width: 8, height: 8)
                }
                Text(compact ? title : manage).font(theme.small).lineLimit(1)
            }
            .padding(.horizontal, 8).padding(.vertical, 5)
            .background(theme.raised, in: Capsule())
        }
        .buttonStyle(.plain)
        .help(([manage] + details).joined(separator: "\n"))
    }

    private var title: String {
        if store.supervisor.status != .online { return tr("引擎离线", "Engine Offline") }
        if store.providerStatuses.isEmpty && store.isProbingProviders { return tr("检测中", "Checking") }
        return ProviderStatus.connectionLabel(store.providerStatuses)
    }
}

struct ProvidersSettingsView: View {
    @Environment(StudioStore.self) private var store
    @State private var adding = false
    @State private var expanded: Set<String> = []

    var body: some View {
        let all = store.providerStatuses
        let connected = all.filter(\.connected)
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Heading(tr("已连接 \(connected.count) / \(all.count) 个模型入口",
                           "\(connected.count) of \(all.count) providers connected"), size: 18)
                Spacer()
                Button(tr("添加自定义接入", "Add Custom"), systemImage: "plus") { adding = true }
                    .rtButton(.primary)
                    .disabled(store.isProbingProviders || !store.savingProviders.isEmpty || store.providerError != nil)
                if store.isProbingProviders { ProgressView().controlSize(.small) }
                Button(tr("重新检测", "Refresh"), systemImage: "arrow.clockwise") {
                    Task { await store.refreshProviderStatuses(force: true) }
                }
                .rtButton()
                .disabled(store.isProbingProviders || !store.savingProviders.isEmpty)
            }
            if let error = store.providerError { Warning(error) }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    group(tr("已连接", "Connected"), connected)
                    group(tr("可接入与未连接", "Available & Not Connected"), all.filter { !$0.connected })
                }.padding(2)
            }
        }
        .sheet(isPresented: $adding) { AddCustomProviderView().environment(store).themedRoot() }
        .task {
            if all.isEmpty { await store.refreshProviderStatuses() }
        }
        // An account that runs out or returns changes the members that use it.
        .task(id: store.snapshot?.peers.map(\.sleepUntil)) { await store.loadQuotaStatus() }
    }

    private func group(_ title: String, _ statuses: [ProviderStatus]) -> some View {
        Section {
            ForEach(statuses) { status in
                ProviderDetailCard(status: status, expanded: Binding(
                    get: { expanded.contains(status.id) },
                    set: { if $0 { expanded.insert(status.id) } else { expanded.remove(status.id) } }
                ))
            }
            if statuses.isEmpty { Hint(tr("暂无", "None")) }
        } header: {
            Heading(title, size: 14).padding(.top, 4)
        }
    }
}
