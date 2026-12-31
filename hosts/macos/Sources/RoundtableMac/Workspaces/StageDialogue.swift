import SwiftUI

/// Questions about a stage and their answers, the newest first and open.
struct StageDialogue: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var run: RunSnapshot
    var stage: StageTarget

    var body: some View {
        let answers = (run.explanations ?? []).filter(stage.matches).reversed()
        let pending = store.asking[store.room].flatMap { $0.stage == stage ? $0 : nil }
        if let pending {
            VStack(alignment: .leading, spacing: 6) {
                Text(pending.text).fontWeight(.medium)
                HStack(spacing: 7) {
                    WorkingDot()
                    Hint(tr("正在解释…", "Explaining…"))
                    Spacer()
                    Button(tr("取消", "Cancel")) { store.cancelExplain() }
                        .rtButton(.ghost)
                        .help(tr("不再等待。已经开始的回答完成后仍会显示在这里。", "Stops waiting. An answer already under way still appears here when it is done."))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .card()
        }
        ForEach(answers) { Answer(entry: $0, isOpen: $0.id == answers.first?.id && pending == nil) }
    }
}

private struct Answer: View {
    var entry: StageExplanation
    @State var isOpen: Bool

    var body: some View {
        DisclosureGroup(isExpanded: $isOpen) {
            VStack(alignment: .leading, spacing: 6) {
                Hint("\(entry.answeredBy) · \(entry.company) · \(entry.durationMs) ms")
                NativeMarkdownView(source: entry.answerMarkdown)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 6)
        } label: {
            Text(Attachment.strip(entry.question)).fontWeight(.medium)
        }
        .card()
    }
}
