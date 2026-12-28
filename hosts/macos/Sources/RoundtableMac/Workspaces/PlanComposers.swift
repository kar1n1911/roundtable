import SwiftUI

/// From idea to draft.
struct IdeaComposer: View {
    /// An empty value asks the engine to detect the runner from the project.
    private static let runners = ["", "node", "npm", "python", "cargo", "go"]

    @Environment(StudioStore.self) private var store

    var body: some View {
        @Bindable var store = store
        VStack(alignment: .leading, spacing: 9) {
            ComposerEditor(
                text: $store.draft.goal,
                placeholder: tr(
                    "哪里不方便，或者想做成什么样？圆桌会提出目标、任务和验收标准。",
                    "What would you like to improve? Roundtable will propose a goal, tasks and acceptance criteria."))
            FlowLayout(spacing: 8) {
                Text(tr("测试", "Tests")).fixedSize()
                GlassPills(
                    tr("测试方式", "Test runner"), selection: $store.draft.testRunner, options: Self.runners
                ) { $0.isEmpty ? tr("自动", "Auto") : $0 }
                ActionButton(tr("生成草案", "Draft Plan"), symbol: "arrow.up", kind: .primary, action: store.generateDraft)
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!store.isOnline)
                    .help("⌘↩")
            }
        }
        .floatingBar()
    }
}

/// Changes a draft in words, or answers the question it came with.
struct RevisionComposer: View {
    @Environment(StudioStore.self) private var store
    var question: String

    var body: some View {
        @Bindable var store = store
        VStack(alignment: .leading, spacing: 9) {
            if !question.isEmpty {
                Label(question, systemImage: "questionmark.bubble").fontWeight(.medium).textSelection(.enabled)
            }
            ComposerEditor(
                text: $store.draft.change,
                placeholder: tr(
                    "想怎么改？例如：先不做第二个任务。没提到的部分保持不变。",
                    "What should change? For example, skip the second task. Other details stay the same."),
                minHeight: 24)
            FlowLayout(spacing: 8) {
                Hint(tr("批准之前可以反复修改。", "Revise as often as needed before approval."))
                ActionButton(
                    question.isEmpty ? tr("提出修改", "Request Changes") : tr("回答并重新起草", "Answer and Redraft"),
                    symbol: "pencil", action: store.reviseDraft
                )
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(!store.isOnline)
                .help("⌘↩")
            }
        }
        .floatingBar(needsAttention: !question.isEmpty)
    }
}
