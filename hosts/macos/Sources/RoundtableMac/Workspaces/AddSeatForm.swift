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
        let providers = store.providers.filter { $0.id != Self.unaddableProvider }
        let provider = providers.first { $0.id == selectedID } ?? providers.first
        VStack(alignment: .leading, spacing: 12) {
            Heading("添加成员")
            if let provider {
                Picker("模型入口", selection: Binding(get: { provider.id }, set: { selectedID = $0 })) {
                    ForEach(providers) { Text($0.label).tag($0.id) }
                }
                .frame(maxWidth: 340)
                // A new identity per provider, so no model list lands on the wrong one.
                SeatFields(provider: provider, snapshot: snapshot, isLocked: isLocked).id(provider.id)
            } else {
                Hint("正在读取可用的模型入口…")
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
        Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 12) {
            GridRow {
                Picker("角色", selection: $role) {
                    ForEach(Labels.roles, id: \.key) { Text($0.value).tag($0.key) }
                }
                Picker("思考等级", selection: $effort) {
                    ForEach(Labels.effortKeys(supported: catalog?.efforts?[model.trimmed]), id: \.self) {
                        Text(Labels.effort($0)).tag($0)
                    }
                }
            }
            GridRow {
                FormField(label: "模型 ID") {
                    HStack {
                        TextField(isLocal ? "必填" : "留空使用默认模型", text: $model).fieldStyle()
                        if let ids = catalog?.ids, !ids.isEmpty {
                            Menu("选择") { ForEach(ids, id: \.self) { id in Button(id) { model = id } } }.fixedSize()
                        }
                    }
                }
                FormField(label: "成员名（可选）") { TextField(suggestedName, text: $name).fieldStyle() }
            }
            if isLocal {
                FormField(label: "127.0.0.1 端口") { TextField("11434", text: $port).fieldStyle().frame(width: 120) }
            }
        }
        Hint("自动档最多用到「高」，更高等级需手动选择。添加后不会立即调用模型。")
        HStack {
            ActionButton("添加成员", symbol: "plus", kind: .primary, action: add).disabled(isLocked)
            ActionButton("读取模型列表", symbol: "arrow.down.circle") {
                let portNumber = isLocal ? try parsedPort() : nil
                catalog = try await store.rpc.models(provider: provider.id, port: portNumber)
            }
            if let catalog { Hint(catalog.ids.isEmpty ? catalog.source : "\(catalog.ids.count) 个模型 · \(catalog.source)") }
        }
    }

    private var suggestedName: String {
        let taken = Set(snapshot.peers.map { $0.who.lowercased() })
        let candidates = [provider.id] + (2...99).map { "\(provider.id)-\($0)" }
        return candidates.first { !taken.contains($0.lowercased()) } ?? provider.id
    }

    private func parsedPort() throws -> Int {
        guard let number = UInt16(port.trimmed), number > 0 else { throw UserError("请填写 1–65535 的端口") }
        return Int(number)
    }

    private func add() async throws {
        if isLocal, model.trimmed.isEmpty { throw UserError("请填写本机服务中的模型 ID") }
        let member = NewMember(
            room: snapshot.room, who: name.trimmed.isEmpty ? suggestedName : name.trimmed, provider: provider.id,
            role: role, model: model.trimmed, effort: EffortMode(key: effort), port: isLocal ? try parsedPort() : nil)
        try await store.execute(.member(.add(member)))
        name = ""
    }
}
