import SwiftUI

/// Tasks of a plan: the graph, then a card each with boundaries, checks and decisions.
struct PlanTasksView: View {
    @Environment(\.rtTheme) private var theme
    var plan: PlanView
    var scrollTo: (String) -> Void
    @State private var selectedTaskID: String?

    var body: some View {
        let isWaiting = { (task: PlanView.Task) in plan.progress[task.id]?.awaitsDecision == true }
        HStack {
            Heading(tr("任务 · \(plan.tasks.count)", "Tasks · \(plan.tasks.count)"))
            Spacer()
            if !plan.progress.isEmpty { Text(summary).font(theme.small.monospacedDigit()).foregroundStyle(theme.muted) }
        }
        TaskDAGCanvasView(tasks: plan.tasks, progress: plan.progress, selectedID: selectedTaskID) { id in
            selectedTaskID = id
            scrollTo(id)
        }
        .onChange(of: plan.tasks.map(\.id)) { _, ids in
            if let selected = selectedTaskID, !ids.contains(selected) { selectedTaskID = nil }
        }
        // Tasks waiting for the user come first.
        ForEach(plan.tasks.filter(isWaiting) + plan.tasks.filter { !isWaiting($0) }) { task in
            let isSelected = selectedTaskID == task.id
            PlanTaskCard(task: task, progress: plan.progress[task.id], isSelected: isSelected) {
                selectedTaskID = isSelected ? nil : task.id
            }
            .id(task.id)
        }
    }

    private var summary: String {
        let states = plan.tasks.map { plan.progress[$0.id]?.state ?? "" }
        let counted = states.count { $0 != "replaced" && $0 != "dropped" }
        return tr(
            "已完成 \(states.count { $0 == "integrated" }) / \(counted)",
            "Completed \(states.count { $0 == "integrated" }) / \(counted)")
    }
}

private struct PlanTaskCard: View {
    @Environment(\.rtTheme) private var theme
    var task: PlanView.Task
    var progress: PlanView.Progress?
    var isSelected: Bool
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
                        Badge(Labels.planState(progress.state), taskTone(progress.state))
                    }
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .help(tr("在依赖图中标出", "Show in the graph"))
            .accessibilityAddTraits(isSelected ? .isSelected : [])
            if let progress, progress.awaitsDecision { DecisionPrompt(task: task, progress: progress) }
            if let error = progress?.error, !error.isEmpty { Warning(Labels.diagnostic(error)) }
            if !task.acceptance.isEmpty {
                Text(task.acceptance).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: 6) {
                boundary(
                    tr("依赖", "Dependencies"), "arrow.right", task.deps, empty: tr("无，可并行", "None, can run in parallel"))
                boundary(tr("可写", "Writable"), "pencil", task.files, tone: \.good)
                boundary(tr("只读", "Read-only"), "lock", task.inputs)
            }
            if !task.checks.isEmpty { checks }
            if let feedback = progress?.feedback, !feedback.isEmpty, progress?.isFinished == false {
                DisclosureGroup(tr("最近反馈", "Latest feedback")) {
                    CodeBlock(text: feedback, language: tr("日志", "Log")).padding(.top, 6)
                }
            }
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

/// A blocked task goes on only as the user decides.
private struct DecisionPrompt: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var task: PlanView.Task
    var progress: PlanView.Progress

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(
                progress.question.isEmpty
                    ? tr("需要你决定是否重试该任务。", "Decide whether to retry this task.") : progress.question
            ).textSelection(.enabled)
            HStack {
                ActionButton(tr("再试一次", "Retry"), symbol: "arrow.clockwise", kind: .primary) {
                    try await decide(.retry)
                }
                ActionButton(tr("放弃该任务", "Drop Task"), kind: .danger) {
                    store.confirmation = ConfirmRequest(
                        title: tr("放弃任务 \(task.id)？", "Drop task \(task.id)?"),
                        message: tr("其余任务会继续执行。", "Other tasks will continue."), actionLabel: tr("放弃", "Drop"),
                        isDestructive: true
                    ) { try await decide(.drop) }
                }
            }
        }
        .padding(11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.warn.tint, in: .rect(cornerRadius: theme.controlRadius))
    }

    private func decide(_ choice: TaskDecision) async throws {
        try await store.execute(.plan(.decide(room: store.room, taskID: task.id, choice: choice)))
    }
}
