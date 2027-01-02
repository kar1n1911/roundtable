import SwiftUI

/// Tasks of a plan: the graph, then a card each with boundaries, checks and decisions.
struct PlanTasksView: View {
    @Environment(\.rtTheme) private var theme
    var plan: PlanView
    var reveal: CardReveal
    var page: ScrollViewProxy
    @State private var selectedTaskID: String?
    /// Tasks that were finished when the page opened. One that finishes while it is read stays open.
    @State private var folded: Set<String>

    init(plan: PlanView, reveal: CardReveal, page: ScrollViewProxy) {
        self.plan = plan
        self.reveal = reveal
        self.page = page
        _folded = State(initialValue: Set(plan.tasks.map(\.id).filter { plan.progress[$0]?.isFinished == true }))
    }

    var body: some View {
        let isWaiting = { (task: PlanView.Task) in plan.progress[task.id]?.awaitsDecision == true }
        HStack {
            Heading(tr("任务 · \(plan.tasks.count)", "Tasks · \(plan.tasks.count)"))
            Spacer()
            if !plan.progress.isEmpty { Text(summary).font(theme.small.monospacedDigit()).foregroundStyle(theme.muted) }
        }
        WorkloadLine(plan: plan)
        TaskDAGCanvasView(tasks: plan.tasks, progress: plan.progress, selectedID: selectedTaskID, onSelect: reveal.show)
        .onChange(of: reveal.target) { _, target in
            guard let id = target?.id, plan.tasks.contains(where: { $0.id == id }) else { return }
            selectedTaskID = id
            folded.remove(id)
            page.scrollTo(id, anchor: .center)
        }
        .onChange(of: plan.tasks.map(\.id)) { _, ids in
            if let selected = selectedTaskID, !ids.contains(selected) { selectedTaskID = nil }
        }
        // Tasks waiting for the user come first.
        LazyVStack(alignment: .leading, spacing: 16) {
            ForEach(plan.tasks.filter(isWaiting) + plan.tasks.filter { !isWaiting($0) }) { task in
                let isSelected = selectedTaskID == task.id
                PlanTaskCard(
                    task: task, progress: plan.progress[task.id], canDrop: plan.canDrop(task.id),
                    isSelected: isSelected, isOpen: isOpen(task.id)
                ) {
                    selectedTaskID = isSelected ? nil : task.id
                }
                .revealed(as: task.id, by: reveal, in: page)
            }
        }
    }

    private func isOpen(_ id: String) -> Binding<Bool> {
        Binding {
            !folded.contains(id)
        } set: { isOpen in
            if isOpen { folded.remove(id) } else { folded.insert(id) }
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
