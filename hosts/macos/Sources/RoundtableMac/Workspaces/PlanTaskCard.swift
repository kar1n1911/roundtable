import SwiftUI

/// One task of a plan: its boundaries, checks, attempts and what the user can decide.
struct PlanTaskCard: View {
    @Environment(\.rtTheme) private var theme
    var task: PlanView.Task
    var progress: PlanView.Progress?
    var canDrop: Bool
    var isSelected: Bool
    /// Whether the requirements of a finished task are shown. Those of other tasks always are.
    @Binding var isOpen: Bool
    var onSelect: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            Button(action: onSelect) {
                HStack(alignment: .firstTextBaseline) {
                    Text(task.id).font(theme.mono).foregroundStyle(isSelected ? theme.accent : theme.muted)
                    Text(task.title).fontWeight(.medium).multilineTextAlignment(.leading)
                    Spacer()
                    if !people.isEmpty { Hint(people).lineLimit(1) }
                    if let progress, !progress.state.isEmpty {
                        Badge(progress.stateLabel, taskTone(progress.state))
                    }
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .help(tr("在依赖图中标出", "Show in the graph"))
            .accessibilityAddTraits(isSelected ? .isSelected : [])
            if let error = progress?.error, !error.isEmpty { FailureText(error) }
            if let progress, progress.awaitsDecision, !progress.question.trimmed.isEmpty {
                StepTextView(progress.question)
            }
            if progress?.isFinished == true {
                DisclosureGroup(tr("查看要求", "View requirements"), isExpanded: $isOpen) {
                    VStack(alignment: .leading, spacing: 11) { requirements }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 8)
                }
            } else {
                requirements
            }
            if let feedback = progress?.feedback, !feedback.isEmpty, progress?.isFinished == false {
                DisclosureGroup(tr("最近反馈", "Latest feedback")) {
                    CodeBlock(text: feedback, language: tr("日志", "Log")).padding(.top, 6)
                }
            }
            if let progress { TaskAttemptsView(progress: progress) }
            if canDrop { DropTaskButton(task: task) }
        }
        .card(needsAttention: progress?.awaitsDecision == true, isSolid: true)
        .overlay {
            if isSelected {
                RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                    .strokeBorder(theme.accent, lineWidth: 2)
                    .allowsHitTesting(false)
            }
        }
    }

    @ViewBuilder private var requirements: some View {
        if !task.acceptance.isEmpty { StepTextView(task.acceptance) }
        VStack(alignment: .leading, spacing: 6) {
            boundary(tr("依赖", "Dependencies"), "arrow.right", task.deps, empty: tr("无，可并行", "None, can run in parallel"))
            boundary(tr("可写", "Writable"), "pencil", task.files, tone: \.good)
            boundary(tr("只读", "Read-only"), "lock", task.inputs)
        }
        if !task.checks.isEmpty { checks }
    }

    private var people: String {
        guard let progress, !progress.worker.isEmpty else { return task.owner }
        return [progress.worker, progress.reviewer].filter { !$0.isEmpty }.joined(separator: " → ")
    }

    private func boundary(
        _ label: String, _ symbol: String, _ values: [String], tone: KeyPath<ThemePalette, Tone> = \.neutral,
        empty: String = tr("无", "None")
    ) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Label(label, systemImage: symbol)
                .font(theme.small)
                .foregroundStyle(theme.muted)
                .frame(width: 62, alignment: .leading)
            if values.isEmpty {
                Hint(empty)
            } else {
                FlowLayout(spacing: 5) { ForEach(values, id: \.self) { Chip(text: $0, tone: tone) } }
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private var checks: some View {
        DisclosureGroup(tr("自动检查 · \(task.checks.count) 项", "Checks · \(task.checks.count)")) {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(task.checks.enumerated()), id: \.offset) { _, check in
                    HStack {
                        Badge(check.mustKeepPassing ? "keep" : "new", check.mustKeepPassing ? \.neutral : \.info)
                        Text(check.name)
                        Hint(
                            check.mustKeepPassing
                                ? tr("改动前后都要通过", "Must pass before and after")
                                : tr("改动前必须失败", "Must fail before changes"))
                    }
                    CodeBlock(text: check.script, language: "script")
                }
            }
            .padding(.top, 8)
        }
    }
}

/// How to go on is chosen once at the top of the page. Here a task can only be given up.
private struct DropTaskButton: View {
    @Environment(StudioStore.self) private var store
    var task: PlanView.Task

    var body: some View {
        ActionButton(tr("放弃该任务", "Drop Task"), kind: .danger) {
            let room = store.room
            let version = store.plan?.version
            store.confirmation = ConfirmRequest(
                title: tr("放弃任务 \(task.id)？", "Drop task \(task.id)?"),
                message: tr("其余任务会继续执行。", "Other tasks will continue."), actionLabel: tr("放弃", "Drop"),
                isDestructive: true
            ) {
                guard store.room == room, store.plan?.version == version else { return }
                // Without `auto` the remaining tasks would lose the authorization they had.
                let auto = store.automation.isEnabled
                try await store.execute(.plan(.decide(room: store.room, taskID: task.id, choice: .drop, auto: auto)))
            }
        }
        .disabled(!store.isOnline)
    }
}
