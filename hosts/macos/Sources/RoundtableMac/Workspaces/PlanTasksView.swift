import SwiftUI

/// Tasks of a plan: the graph, then a card each with boundaries, checks and decisions.
struct PlanTasksView: View {
    @Environment(\.rtTheme) private var theme
    var plan: PlanView
    var scrollTo: (String) -> Void

    var body: some View {
        let isWaiting = { (task: PlanView.Task) in plan.progress[task.id]?.awaitsDecision == true }
        HStack {
            Heading("任务 · \(plan.tasks.count)")
            Spacer()
            if !plan.progress.isEmpty { Text(summary).font(theme.small.monospacedDigit()).foregroundStyle(theme.muted) }
        }
        TaskDAGCanvasView(tasks: plan.tasks, progress: plan.progress, onSelect: scrollTo)
        // Tasks waiting for the user come first.
        ForEach(plan.tasks.filter(isWaiting) + plan.tasks.filter { !isWaiting($0) }) { task in
            PlanTaskCard(task: task, progress: plan.progress[task.id]).id(task.id)
        }
    }

    private var summary: String {
        let states = plan.tasks.map { plan.progress[$0.id]?.state ?? "" }
        let counted = states.count { $0 != "replaced" && $0 != "dropped" }
        return "已完成 \(states.count { $0 == "integrated" }) / \(counted)"
    }
}

private struct PlanTaskCard: View {
    @Environment(\.rtTheme) private var theme
    var task: PlanView.Task
    var progress: PlanView.Progress?

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(alignment: .firstTextBaseline) {
                Text(task.id).font(theme.mono).foregroundStyle(theme.muted)
                Text(task.title).fontWeight(.medium).textSelection(.enabled)
                Spacer()
                if !people.isEmpty { Hint(people).lineLimit(1) }
                if let progress, !progress.state.isEmpty {
                    Badge(Labels.planState(progress.state), taskTone(progress.state))
                }
            }
            if let progress, progress.awaitsDecision { DecisionPrompt(task: task, progress: progress) }
            if let error = progress?.error, !error.isEmpty { Warning(error) }
            if !task.acceptance.isEmpty {
                Text(task.acceptance).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: 6) {
                boundary("依赖", "arrow.right", task.deps, empty: "无，可并行")
                boundary("可写", "pencil", task.files, tone: \.good)
                boundary("只读", "lock", task.inputs)
            }
            if !task.checks.isEmpty { checks }
            if let feedback = progress?.feedback, !feedback.isEmpty, progress?.isFinished == false {
                DisclosureGroup("最近反馈") { CodeBlock(text: feedback, language: "日志").padding(.top, 6) }
            }
        }
        .card(needsAttention: progress?.awaitsDecision == true, isSolid: true)
    }

    private var people: String {
        guard let progress, !progress.worker.isEmpty else { return task.owner }
        return [progress.worker, progress.reviewer].filter { !$0.isEmpty }.joined(separator: " → ")
    }

    private func boundary(
        _ label: String, _ symbol: String, _ values: [String], tone: KeyPath<ThemePalette, Tone> = \.neutral,
        empty: String = "无"
    ) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Label(label, systemImage: symbol)
                .font(theme.small)
                .foregroundStyle(theme.muted)
                .frame(width: 62, alignment: .leading)
            if values.isEmpty { Hint(empty) } else {
                FlowLayout(spacing: 5) { ForEach(values, id: \.self) { Chip(text: $0, tone: tone) } }
            }
        }
    }

    private var checks: some View {
        DisclosureGroup("自动检查 · \(task.checks.count) 项") {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(task.checks.enumerated()), id: \.offset) { _, check in
                    HStack {
                        Badge(check.mustKeepPassing ? "keep" : "new", check.mustKeepPassing ? \.neutral : \.info)
                        Text(check.name)
                        Hint(check.mustKeepPassing ? "改动前后都要通过" : "改动前必须失败")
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
            Text(progress.question.isEmpty ? "需要你决定是否重试该任务。" : progress.question).textSelection(.enabled)
            HStack {
                ActionButton("再试一次", symbol: "arrow.clockwise", kind: .primary) { try await decide(.retry) }
                ActionButton("放弃该任务", kind: .danger) {
                    store.confirmation = ConfirmRequest(
                        title: "放弃任务 \(task.id)？", message: "其余任务会继续执行。", actionLabel: "放弃", isDestructive: true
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
