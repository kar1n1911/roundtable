import SwiftUI

/// Shown when a plan cannot go on by itself. A blocked one can keep what has already passed.
struct PlanRecoveryCard: View {
    @Environment(StudioStore.self) private var store
    var plan: PlanView
    var onSelect: (String) -> Void

    var body: some View {
        @Bindable var store = store
        RecoveryCard(
            title: title, detail: Labels.diagnostic(plan.blockedReason), items: plan.blockedTasks,
            note: $store.draft.blockedNote,
            placeholder: tr(
                "备注（可选）：补充修改说明、实现要求或复核边界…", "Optional note: add fix instructions or review constraints…"),
            rewriteTitle: tr("重新写整个方案", "Rewrite Entire Plan"),
            isDisabled: store.submitting.contains(store.room),
            onSelect: onSelect, onFix: store.retryBlockedTasks, onRewrite: store.rewritePlan)
    }

    private var title: String {
        switch plan.status {
        case "blocked": tr("复核未通过 · 选择处理方式", "Review did not pass · Choose how to proceed")
        case "stopped": tr("计划已停止 · 可以重新写方案", "Plan stopped · You can rewrite it")
        default: tr("计划未能完成 · 可以重新写方案", "Plan did not complete · You can rewrite it")
        }
    }
}

extension PlanView {
    var needsRecovery: Bool { ["blocked", "failed", "stopped"].contains(status) }

    /// Tasks that wait for the user. None once the plan itself has ended.
    var blockedTasks: [String] {
        guard status == "blocked" else { return [] }
        return tasks.map(\.id).filter { progress[$0]?.state == "blocked" || progress[$0]?.awaitsDecision == true }
    }

    /// The page already shows `error` above the card.
    var blockedReason: String {
        guard status == "blocked" else { return "" }
        if !question.trimmed.isEmpty { return question }
        guard error.isEmpty else { return "" }
        let first = blockedTasks.compactMap { progress[$0] }.first
        return [first?.question, first?.error].compactMap { $0 }.first { !$0.trimmed.isEmpty } ?? ""
    }

    /// Other tasks build on the result of a task, so only one that nothing needs can be dropped.
    func canDrop(_ id: String) -> Bool {
        blockedTasks.contains(id) && !tasks.contains { $0.deps.contains(id) }
    }
}
