import SwiftUI

/// Adds one seat: provider, model, role and reasoning effort.
struct AddSeatForm: View {
    /// Binding an Orca session needs a session ID, which the `add` command does not carry.
    private static let unaddableProvider = "orca-session"

    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot
    var isLocked: Bool
    @State private var selectedID = ""

    var body: some View {
        let disabled = Set(store.providerStatuses.filter { !$0.enabled }.map(\.id))
        let providers = store.providers.filter { $0.id != Self.unaddableProvider && !disabled.contains($0.id) }
        let provider = providers.first { $0.id == selectedID } ?? providers.first
        VStack(alignment: .leading, spacing: 12) {
            Heading(tr("添加成员", "Add Member"))
            if let provider {
                Picker(tr("模型入口", "Provider"), selection: Binding(get: { provider.id }, set: { selectedID = $0 })) {
                    ForEach(providers) { Text($0.displayName).tag($0.id) }
                }
                .frame(maxWidth: 340)
                // A new identity per provider, so no model list lands on the wrong one.
                SeatFields(provider: provider, snapshot: snapshot, isLocked: isLocked)
                    .id(provider.id)
            } else {
                Hint(tr("正在读取可用的模型入口…", "Loading providers…"))
            }
        }
        .card()
    }
}

private struct SeatFields: View {
    @Environment(StudioStore.self) private var store
    var provider: ProviderInfo
    var snapshot: RoomSnapshot
    var isLocked: Bool

    @State private var role: String
    @State private var effort: String
    @State private var model = ""
    @State private var port = "11434"
    @State private var name = ""
    @State private var catalog: ModelCatalog?

    init(provider: ProviderInfo, snapshot: RoomSnapshot, isLocked: Bool) {
        self.provider = provider
        self.snapshot = snapshot
        self.isLocked = isLocked
        _role = State(initialValue: provider.defaultRole)
        _effort = State(initialValue: provider.defaultEffort.key)
    }

    private var isLocal: Bool { provider.id == "local" }

    var body: some View {
        let status = store.providerStatuses.first { $0.id == provider.id }
        Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 12) {
            GridRow {
                Picker(tr("角色", "Role"), selection: $role) {
                    ForEach(Labels.roles, id: \.key) { Text($0.value).tag($0.key) }
                }
                Picker(tr("思考等级", "Reasoning effort"), selection: $effort) {
                    ForEach(Labels.effortKeys(supported: catalog?.efforts?[model.trimmed]), id: \.self) {
                        Text(Labels.effort($0)).tag($0)
                    }
                }
            }
            GridRow {
                FormField(label: tr("模型 ID", "Model ID")) {
                    HStack {
                        TextField(
                            isLocal ? tr("必填", "Required") : tr("留空使用默认模型", "Leave blank for default"), text: $model
                        ).fieldStyle()
                        if let ids = catalog?.ids, !ids.isEmpty {
                            Menu(tr("选择", "Choose")) { ForEach(ids, id: \.self) { id in Button(id) { model = id } } }
                                .fixedSize()
                        }
                    }
                }
                FormField(label: tr("成员名（可选）", "Member name (optional)")) {
                    TextField(suggestedName, text: $name).fieldStyle()
                }
            }
            if isLocal {
                FormField(label: tr("127.0.0.1 端口", "127.0.0.1 port")) {
                    TextField("11434", text: $port).fieldStyle().frame(width: 120)
                }
            }
        }
        .onChange(of: status, initial: true) { _, value in
            guard let value, value.isCustom || isLocal else { return }
            catalog = ModelCatalog(ids: value.models.filter { !value.disabledModels.contains($0) }, source: value.label)
        }
        Hint(
            tr(
                "自动档最多用到「高」，更高等级需手动选择。添加后不会立即调用模型。",
                "Auto uses up to High. Choose higher levels manually. Adding a member makes no calls."))
        HStack {
            ActionButton(tr("添加成员", "Add Member"), symbol: "plus", kind: .primary, action: add).disabled(isLocked)
            ActionButton(tr("读取模型列表", "Load Models"), symbol: "arrow.down.circle") {
                let portNumber = isLocal ? try parsedPort() : nil
                catalog = try await store.rpc.models(provider: provider.id, port: portNumber)
            }
            if let catalog {
                Hint(
                    catalog.ids.isEmpty
                        ? catalog.displaySource
                        : tr(
                            "\(catalog.ids.count) 个模型 · \(catalog.displaySource)",
                            "\(catalog.ids.count) models · \(catalog.displaySource)"))
            }
        }
    }

    private var suggestedName: String {
        let taken = Set(snapshot.peers.map { $0.who.lowercased() })
        let candidates = [provider.id] + (2...99).map { "\(provider.id)-\($0)" }
        return candidates.first { !taken.contains($0.lowercased()) } ?? provider.id
    }

    private func parsedPort() throws -> Int {
        guard let number = UInt16(port.trimmed), number > 0 else {
            throw UserError(tr("请填写 1–65535 的端口", "Enter a port from 1 to 65535."))
        }
        return Int(number)
    }

    private func add() async throws {
        if isLocal, model.trimmed.isEmpty { throw UserError(tr("请填写本机服务中的模型 ID", "Enter the local model ID.")) }
        let member = NewMember(
            room: snapshot.room, who: name.trimmed.isEmpty ? suggestedName : name.trimmed, provider: provider.id,
            role: role, model: model.trimmed, effort: EffortMode(key: effort), port: isLocal ? try parsedPort() : nil)
        try await store.execute(.member(.add(member)))
        name = ""
    }
}
