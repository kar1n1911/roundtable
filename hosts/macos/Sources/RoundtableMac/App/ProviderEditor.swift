import SwiftUI

struct ProviderEditor: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    let status: ProviderStatus
    @State private var draft = CustomProviderDraft()
    @State private var removing = false
    @State private var enabled = true
    @State private var model = ""
    @State private var path = ""
    @State private var endpoint = ""
    @State private var hidden: Set<String> = []
    @State private var key = ""
    @State private var errorText: String?
    @State private var saved = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Toggle(tr("启用", "Enabled"), isOn: $enabled).toggleStyle(.switch)
            HStack {
                Text(tr("默认模型", "Default Model"))
                TextField(tr("自动选择", "Automatic"), text: $model)
                if !status.models.isEmpty {
                    Menu(tr("选择模型", "Choose Model")) {
                        ForEach(status.models, id: \.self) { name in
                            Button(name) { model = name }
                        }
                    }.fixedSize()
                }
            }
            if !status.models.isEmpty {
                Hint(tr("点击模型名称，选择在模型列表中显示的项目。", "Click a model to show or hide it in model lists."))
                FlowLayout {
                    ForEach(status.models, id: \.self) { name in
                        Button {
                            if !hidden.insert(name).inserted { hidden.remove(name) }
                        } label: {
                            Chip(text: (hidden.contains(name) ? "○ " : "✓ ") + name,
                                 tone: hidden.contains(name) ? \.neutral : \.info)
                        }.buttonStyle(.plain)
                    }
                }
            }
            if status.isCustom {
                CustomFields(draft: $draft, cli: status.kind == "cli", address: status.kind == "cli" ? $path : $endpoint)
            } else if status.kind == "cli" {
                HStack {
                    Text(tr("CLI 路径", "CLI Path"))
                    TextField(tr("自动查找", "Auto-detect"), text: $path).font(theme.mono)
                    Button(tr("浏览…", "Browse…")) {
                        let panel = NSOpenPanel()
                        panel.canChooseDirectories = false
                        panel.showsHiddenFiles = true
                        if panel.runModal() == .OK, let url = panel.url { path = url.path }
                    }.rtButton()
                    Button(tr("重置默认", "Reset")) { path = "" }.rtButton(.ghost)
                }
            }
            if status.id == "local" {
                ManualModels(text: $draft.models)
                HStack {
                    Text(tr("服务地址", "Base URL"))
                    TextField("http://127.0.0.1:1234/v1", text: $endpoint).font(theme.mono)
                    Button("Ollama · 11434") { endpoint = "http://127.0.0.1:11434/v1" }.rtButton()
                    Button("LM Studio · 1234") { endpoint = "http://127.0.0.1:1234/v1" }.rtButton()
                }
            }
            if status.kind != "oauth" {
                HStack {
                    Text(tr("API 密钥", "API Key"))
                    SecureField(status.maskedApiKey ?? tr("可选", "Optional"), text: $key)
                    Button(tr("保存密钥", "Save Key")) { save() }.rtButton().disabled(key.trimmed.isEmpty)
                    Button(tr("清除", "Clear")) { save(clear: true) }.rtButton(.danger).disabled(!status.hasApiKey)
                }
            }
            if let errorText { Warning(errorText) }
            HStack {
                if status.isCustom {
                    Button(tr("移除此接入", "Remove Provider")) { removing = true }.rtButton(.danger)
                        .confirmationDialog(tr("移除「\(status.label)」？", "Remove \(status.label)?"),
                                            isPresented: $removing, titleVisibility: .visible) {
                            Button(tr("移除", "Remove"), role: .destructive) {
                                Task {
                                    do { try await store.removeProvider(id: status.id) }
                                    catch { errorText = error.localizedDescription }
                                }
                            }
                        } message: {
                            Text(tr("将删除配置和密钥，已有席位将无法使用此入口。", "This deletes the configuration and key. Existing seats lose access."))
                        }
                }
                if store.savingProviders.contains(status.id) { ProgressView().controlSize(.small) }
                if saved && !dirty { Badge(tr("已保存", "Saved"), \.good) }
                Spacer()
                Button(tr("保存设置", "Save Changes")) { save() }.rtButton(.primary).disabled(!dirty)
            }
        }
        .disabled(store.isProbingProviders || store.savingProviders.contains(status.id))
        .onChange(of: status.id, initial: true) { reset() }
        .onChange(of: status) { old, _ in
            if !changed(from: old) || store.savingProviders.contains(status.id) { reset() }
        }
    }

    private func reset() {
        draft = CustomProviderDraft(status)
        enabled = status.enabled
        model = status.defaultModel
        path = status.binaryPath ?? ""
        endpoint = status.endpoint ?? ""
        hidden = Set(status.disabledModels)
        key = ""
    }

    private var dirty: Bool { changed(from: status) }

    private func changed(from original: ProviderStatus) -> Bool {
        draft != CustomProviderDraft(original) || enabled != original.enabled || model != original.defaultModel || path != (original.binaryPath ?? "")
            || endpoint != (original.endpoint ?? "") || hidden != Set(original.disabledModels) || !key.isEmpty
    }

    private func save(clear: Bool = false) {
        // Leave auto-detected paths and model defaults unpinned when editing other fields.
        var params = ConfigureProviderParams(
            id: status.id, enabled: enabled,
            binaryPath: path == (status.binaryPath ?? "") ? nil : path,
            defaultModel: model == status.defaultModel ? nil : model,
            baseUrl: endpoint == (status.endpoint ?? "") ? nil : endpoint,
            apiKey: clear || key.trimmed.isEmpty ? nil : key.trimmed,
            clearApiKey: clear, disabledModels: hidden.sorted())
        if status.isCustom {
            do { try draft.apply(to: &params, cli: status.kind == "cli") }
            catch { errorText = error.localizedDescription; return }
        } else if status.id == "local" {
            params.customModels = CustomProviderDraft.parseModels(draft.models)
        }
        errorText = nil
        saved = false
        Task {
            do {
                try await store.configureProvider(params)
                key = ""
                saved = true
            } catch { errorText = error.localizedDescription }
        }
    }
}
