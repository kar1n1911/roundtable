import SwiftUI

/// 「过往记录」: research reports of 1.x. They are read here, new goals start in the studio.
struct ArchiveSheet: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        @Bindable var store = store
        VStack(spacing: 0) {
            HStack {
                Heading(tr("过往记录", "Archive"))
                Spacer()
                Button(tr("关闭", "Close")) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                    .rtButton()
            }
            .padding(14)
            // A study started elsewhere locks the project, so it can be stopped from here.
            if let study = store.study, study.isActive { StudyProgressCard(study: study).padding([.horizontal, .bottom], 14) }
            Divider()
            HistoryWorkspaceView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(width: 980, height: 680)
        .background { CanvasBackground() }
        .overlay(alignment: .top) { ToastView() }
        .confirmation($store.confirmation, in: .archive)
    }
}

/// Published rounds on the left, the chosen one's reports on the right.
private struct HistoryWorkspaceView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        let selected = store.history.first { $0.round == store.openedRound } ?? store.history.first
        Group {
            if let selected {
                HStack(spacing: 0) {
                    ScrollView {
                        LazyVStack(spacing: 6) {
                            ForEach(store.history) { item in
                                RoundRow(item: item, isSelected: item.round == selected.round) { open(item.round) }
                            }
                        }
                        .padding(12)
                    }
                    .frame(width: 270)
                    Divider()
                    PageLayout { round(selected) }
                }
            } else {
                ContentUnavailableView(
                    tr("还没有已公开的研究", "No published research"), systemImage: "clock.arrow.circlepath",
                    description: Text(tr("研究公开稿件后会出现在这里。", "Published drafts will appear here.")))
            }
        }
        // A finished stage changes the list as well.
        .task(id: store.study?.published) {
            do { try await store.loadHistory() } catch { store.report(error) }
        }
    }

    @ViewBuilder
    private func round(_ item: StudyHistoryItem) -> some View {
        let followUps = store.history.filter { $0.source?.round == item.round }
        VStack(alignment: .leading, spacing: 8) {
            Heading(item.question, size: 21).textSelection(.enabled)
            FlowLayout {
                if let source = item.source {
                    Button(tr("来源 · \(Labels.source(source))", "Source · \(Labels.source(source))")) {
                        open(source.round, phase: source.phase)
                    }
                    .disabled(!store.history.contains { $0.round == source.round })
                }
                ForEach(followUps) { next in
                    Button(
                        tr(
                            "后续 · \(next.source?.kind.label ?? "") · \(Labels.shortRound(next.round))",
                            "Follow-up · \(next.source?.kind.label ?? "") · \(Labels.shortRound(next.round))")
                    ) { open(next.round) }
                }
            }
            .rtButton()
        }
        ReportReaderView(item: item, initialPhase: store.openedPhase)
            .id("\(item.round)/\(store.openedPhase ?? "")")
    }

    private func open(_ round: String, phase: String? = nil) {
        store.openedRound = round
        store.openedPhase = phase
    }
}

private struct RoundRow: View {
    @Environment(\.rtTheme) private var theme
    var item: StudyHistoryItem
    var isSelected: Bool
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: theme.controlRadius + 2)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                Text(item.question.shortened(to: 80)).lineLimit(2).multilineTextAlignment(.leading)
                FlowLayout(spacing: 4) {
                    Text(Labels.shortRound(item.round)).font(theme.mono).foregroundStyle(theme.muted)
                    if let source = item.source { Badge(source.kind.label, \.info) }
                    if !item.phases.contains("summary") {
                        Badge(
                            item.phases.last.map { tr("停在\(Labels.phase($0))", "Stopped at \(Labels.phase($0))") }
                                ?? tr("没有公开稿件", "No published drafts"), \.warn)
                    }
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isSelected ? theme.accent.opacity(0.12) : .clear, in: shape)
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
