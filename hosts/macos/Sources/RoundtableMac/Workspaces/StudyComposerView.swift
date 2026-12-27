import SwiftUI
import UniformTypeIdentifiers

/// Where a round starts: the question, attachments, input budget and workflow.
struct StudyComposerView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var snapshot: RoomSnapshot
    @State private var isDropTarget = false
    @State private var isReading = false
    @State private var isSettingsOpen = false

    var body: some View {
        @Bindable var store = store
        let draft = store.draft
        let canStart = snapshot.online && snapshot.enabledMembers.count >= 2 && !isReading
        VStack(alignment: .leading, spacing: 9) {
            if let source = draft.continuation { origin(source) }
            if !draft.materials.isEmpty { MaterialChips() }
            ComposerEditor(
                text: $store.draft.question,
                placeholder: draft.continuation == nil ? "说说你的想法，或者哪里让你觉得不方便…" : "补充要求或问题…")
            HStack {
                ActionButton(isReading ? "正在提取文字…" : "材料", symbol: "plus") {
                    await add(FilePanels.chooseFiles(message: "选择 .docx 或 UTF-8 文本，每份最多 6 MiB", allowsMany: true))
                }
                .disabled(isReading)
                ActionButton(workflowLabel, symbol: "slider.horizontal.3") { isSettingsOpen.toggle() }
                    .popover(isPresented: $isSettingsOpen, arrowEdge: .top) {
                        StudySettingsView(snapshot: snapshot).themedPopover()
                    }
                GlassPills(
                    "输入预算", selection: $store.draft.setup.budget, options: [0, 32, 64, 96]
                ) { $0 == 0 ? "自动" : $0 == 96 ? "96 KiB" : "\($0)" }
                .help("每次调用的输入预算")
                Spacer()
                ActionButton("开始研究", symbol: "arrow.up", kind: .primary) { try store.startStudy() }
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!canStart)
                    .help("⌘↩")
            }
            if snapshot.enabledMembers.count < 2 {
                HStack {
                    Hint("独立研究至少需要两位成员。")
                    ActionButton("去组队", kind: .ghost) { store.workspace = .members }
                }
            }
        }
        .floatingBar()
        .overlay {
            if isDropTarget {
                RoundedRectangle(cornerRadius: FloatingBar.radius, style: .continuous)
                    .strokeBorder(theme.accent, style: StrokeStyle(lineWidth: 2, dash: [6]))
            }
        }
        .onDrop(of: [.fileURL], isTargeted: $isDropTarget) { providers in
            store.perform { await add(await Self.fileURLs(from: providers)) }
            return true
        }
    }

    private var workflowLabel: String {
        let setup = store.draft.setup
        let seats = setup.manualSeats.map { "\($0.count) 人" }
        return [setup.workflow?.name ?? "自由研究", seats].compactMap { $0 }.joined(separator: " · ")
    }

    private func origin(_ source: ContinuationSource) -> some View {
        HStack {
            Label(Labels.source(source), systemImage: "link").fontWeight(.medium)
            Hint("仅继承原题和此阶段的公开稿")
            Spacer()
            ActionButton("移除来源", kind: .ghost) { store.draft.continuation = nil }
        }
        .padding(.horizontal, 9)
        .background(theme.accent.opacity(0.09), in: .rect(cornerRadius: theme.controlRadius))
    }

    private func add(_ files: [URL]) async {
        guard !isReading else { return }
        isReading = true
        defer { isReading = false }
        do { try await store.addMaterials(files) } catch { store.report(error) }
    }

    private static func fileURLs(from providers: [NSItemProvider]) async -> [URL] {
        var urls: [URL] = []
        for provider in providers {
            let url = await withCheckedContinuation { continuation in
                _ = provider.loadObject(ofClass: URL.self) { url, _ in continuation.resume(returning: url) }
            }
            if let url { urls.append(url) }
        }
        return urls
    }
}

/// Attached files. Clicking one shows the text that will be sent.
private struct MaterialChips: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @State private var previewed: String?

    var body: some View {
        FlowLayout {
            ForEach(store.draft.materials, id: \.name) { material in
                HStack(spacing: 5) {
                    Button(material.name, systemImage: "doc.text") { previewed = material.name }
                        .popover(isPresented: isPreviewed(material.name)) { preview(material).themedPopover() }
                    if material.clipped { Badge("节选", \.warn) }
                    Button("移除 \(material.name)", systemImage: "xmark") {
                        store.draft.materials.removeAll { $0.name == material.name }
                    }
                    .labelStyle(.iconOnly)
                    .imageScale(.small)
                }
                .buttonStyle(.plain)
                .font(theme.small)
                .padding(.horizontal, 9)
                .frame(height: 25)
                .background(theme.neutral.tint, in: .capsule)
            }
        }
    }

    private func isPreviewed(_ name: String) -> Binding<Bool> {
        Binding(get: { previewed == name }, set: { if !$0 { previewed = nil } })
    }

    private func preview(_ material: StudyMaterial) -> some View {
        ScrollView {
            Text(material.text).font(theme.mono).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(14)
        .frame(width: 480, height: 320)
    }
}
