import SwiftUI

/// 「想法 · 盲审」: the current round, its published documents and the composer.
struct ResearchWorkspaceView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var snapshot: RoomSnapshot

    var body: some View {
        let study = StudyView(snapshot)
        PageLayout {
            if let plan = store.plan, let attention = plan.attention {
                HStack {
                    Text(tr("计划 v\(plan.version) \(attention.label)", "Plan v\(plan.version) · \(attention.label)"))
                        .fontWeight(.medium)
                    Text(plan.goal.shortened(to: 60)).foregroundStyle(theme.muted).lineLimit(1)
                    Spacer()
                    ActionButton(tr("查看计划", "View Plan"), symbol: "arrow.right") { store.workspace = .plan }
                }
                .card(needsAttention: true, padding: 11)
            }
            if let study {
                VStack(alignment: .leading, spacing: 4) {
                    Heading(study.question, size: 21).textSelection(.enabled)
                    if !study.staffing.isEmpty { Hint(study.staffing) }
                }
                StudyProgressCard(study: study)
                if !study.published.isEmpty {
                    ReportReaderView(
                        item: StudyHistoryItem(
                            round: study.round, question: study.question, phases: study.published, source: study.source)
                    )
                }
            } else {
                Welcome()
            }
        } footer: {
            if store.isRoomLocked {
                Hint(
                    study?.isActive == true
                        ? tr("研究进行中，结束后可发起下一轮。", "Start another round after this one ends.")
                        : tr("计划进行中，结束后可发起研究。", "Start research after the plan finishes.")
                )
                .floatingNote()
            } else {
                StudyComposerView(snapshot: snapshot)
            }
        }
    }
}

private struct Welcome: View {
    @Environment(\.rtTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Heading(tr("让不同公司的模型先各自作答，再互相挑错", "Independent answers and cross-review"), size: 22)
            Text(
                tr(
                    "写下想法或疑问。成员看不到彼此的答案，交叉审查后给出一份综合报告，结论由你决定。",
                    "Describe an idea or question. Members answer independently, then review each other’s work. Read the summary and draw your own conclusions."
                )
            )
            .foregroundStyle(theme.muted)
        }
        .padding(.vertical, 28)
    }
}
