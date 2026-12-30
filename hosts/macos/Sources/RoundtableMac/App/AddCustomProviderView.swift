import SwiftUI

struct AddCustomProviderView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var draft = CustomProviderDraft()
    @State private var cli = false
    @State private var manualId: String?
    @State private var address = ""
    @State private var key = ""
    @State private var model = ""
    @State private var errorText: String?
    @State private var saving = false

    private var taken: Set<String> {
        Set(store.providerStatuses.map(\.id) + store.providers.map(\.id))
            .union(["claude", "codex", "agy", "local", "chatgpt", "orca-session", "gemini", "oauth"])
    }

    private var id: String {
        manualId?.trimmed ?? CustomProviderDraft.slug(draft.name, taken: taken)
    }

    private var problem: String? {
        if taken.contains(id) { return tr("标识已被使用", "This ID is already in use.") }
        if id.range(of: "^[a-z0-9][a-z0-9_-]{1,31}$", options: .regularExpression) == nil {
            return tr("标识需为 2 到 32 位，以小写字母或数字开头，可含 - 和 _。",
                      "Use 2 to 32 lowercase letters, digits, - or _. Start with a letter or digit.")
        }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Heading(tr("添加自定义接入", "Add Custom Provider"), size: 19)
            Picker(tr("接入方式", "Type"), selection: $cli) {
                Text(tr("OpenAI 兼容接口 (HTTP API)", "OpenAI-compatible HTTP API")).tag(false)
                Text(tr("自定义 CLI 工具 (Command Line)", "Custom CLI (Command Line)")).tag(true)
            }.pickerStyle(.segmented).labelsHidden()
                .onChange(of: cli) { preset("", "") }
            presets
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    LabeledContent(tr("标识 ID", "Provider ID")) {
                        TextField("custom", text: Binding(get: { manualId ?? id }, set: { manualId = $0 }))
                        Button(tr("自动", "Auto")) { manualId = nil }.rtButton(.ghost)
                    }
                    if let problem { Warning(problem) }
                    CustomFields(draft: $draft, cli: cli, address: $address)
                    LabeledContent(tr("默认模型", "Default Model")) {
                        TextField(tr("可选", "Optional"), text: $model)
                    }
                    LabeledContent(tr("API 密钥", "API Key")) {
                        SecureField(tr("可选", "Optional"), text: $key)
                    }
                    if let errorText { Warning(errorText) }
                }.padding(4).card().padding(2)
            }
            HStack {
                if saving { ProgressView().controlSize(.small) }
                Spacer()
                Button(tr("取消", "Cancel")) { dismiss() }.keyboardShortcut(.cancelAction).rtButton()
                Button(tr("添加接入", "Add Provider"), action: add).rtButton(.primary)
                    .disabled(problem != nil || draft.name.trimmed.isEmpty || address.trimmed.isEmpty)
            }
        }
        .padding(22).frame(width: 646, height: 560)
        .disabled(saving).interactiveDismissDisabled(saving)
        .background { CanvasBackground() }
    }

    private var presets: some View {
        FlowLayout {
            if cli {
                Button("OpenCode") { preset("OpenCode", "opencode") }
                Button("Aider") { preset("Aider", "aider") }
                Button(tr("通用 Stdin", "Generic Stdin")) { preset("", "") }
            } else {
                Button("OpenRouter") { preset("OpenRouter", "https://openrouter.ai/api/v1") }
                Button("DeepSeek") { preset("DeepSeek", "https://api.deepseek.com/v1") }
                Button("SiliconFlow") { preset("SiliconFlow", "https://api.siliconflow.cn/v1") }
                Button("Ollama") { preset("Ollama", "http://127.0.0.1:11434/v1") }
                Button("vLLM / LiteLLM") { preset("vLLM", "http://127.0.0.1:8000/v1") }
                Button(tr("空白", "Blank")) { preset("", "") }
            }
        }.rtButton()
    }

    private func preset(_ name: String, _ target: String) {
        key = ""
        manualId = nil
        errorText = nil
        address = target
        draft = CustomProviderDraft()
        draft.name = name
        draft.vendor = target.hasPrefix("http://127.") ? "Local" : name
        model = name == "DeepSeek" ? "deepseek-reasoner" : ""
        if name == "DeepSeek" { draft.models = "deepseek-reasoner, deepseek-chat" }
        if cli {
            draft.mode = name.isEmpty ? "stdin" : "arg"
            switch name {
            case "OpenCode": draft.arguments = "run -m {model}"
            case "Aider": draft.arguments = "--model {model} --yes-always --message {prompt}"
            default: draft.arguments = "--model {model}"
            }
        }
    }

    private func add() {
        var params = ConfigureProviderParams(id: id, enabled: true, binaryPath: cli ? address.trimmed : nil,
            defaultModel: model.trimmed, baseUrl: cli ? nil : address.trimmed,
            apiKey: key.trimmed.isEmpty ? nil : key.trimmed, custom: true, kind: cli ? "cli" : "http")
        do { try draft.apply(to: &params, cli: cli) }
        catch { errorText = error.localizedDescription; return }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await store.configureProvider(params)
                dismiss()
            } catch { errorText = error.localizedDescription }
        }
    }
}

struct CustomFields: View {
    @Binding var draft: CustomProviderDraft
    let cli: Bool
    @Binding var address: String

    var body: some View {
        LabeledContent(tr("显示名称", "Name")) { TextField("My Provider", text: $draft.name) }
        LabeledContent(tr("厂商分组", "Vendor Group")) { TextField(draft.name, text: $draft.vendor) }
        if cli {
            LabeledContent(tr("可执行程序或路径", "Executable")) {
                TextField("opencode", text: $address)
                Button(tr("浏览…", "Browse…")) {
                    let panel = NSOpenPanel()
                    panel.showsHiddenFiles = true
                    if panel.runModal() == .OK, let url = panel.url { address = url.path }
                }.rtButton()
            }
            LabeledContent(tr("参数模板", "Arguments")) {
                TextField("run -m {model} {prompt}", text: $draft.arguments, axis: .vertical)
            }
            Picker(tr("提示词传入方式", "Prompt Passing"), selection: $draft.mode) {
                Text("Stdin").tag("stdin")
                Text(tr("命令行参数", "Argument")).tag("arg")
            }.pickerStyle(.segmented)
            LabeledContent(tr("密钥环境变量", "API Key Env Var")) {
                TextField("OPENROUTER_API_KEY", text: $draft.environment)
            }
            Hint(tr("用引号包住含空格的参数。仅使用可信工具，Aider 预设会自动确认操作，可能修改文件。",
                    "Quote arguments with spaces. Use trusted tools only. The Aider preset auto-confirms actions and may edit files."))
        } else {
            LabeledContent(tr("服务地址", "Base URL")) { TextField("https://example.com/v1", text: $address) }
        }
        ManualModels(text: $draft.models)
    }
}

struct ManualModels: View {
    @Binding var text: String
    var body: some View {
        LabeledContent(tr("手动模型列表", "Manual Models")) {
            TextField(tr("用逗号或换行分隔", "Separate with commas or new lines"), text: $text, axis: .vertical)
        }
    }
}
