import SwiftUI

/// Shown when a plan cannot go on by itself. A blocked one can keep what has already passed.
struct PlanRecoveryCard: View {
    @Environment(StudioStore.self) private var store
    var plan: PlanView
    var onSelect: (String) -> Void

    var body: some View {
        @Bindable var store = store
        let approve: @MainActor () async throws -> Void = { try await store.approve(plan) }
        let resume = plan.canResume ? approve : nil
        RecoveryCard(
            title: title, detail: plan.blockedReason, tried: plan.triedText(store.automation), items: plan.blockedTasks,
            note: $store.draft.blockedNote,
            placeholder: plan.canResume
                ? tr(
                    "备注（可选）：重新写方案时的补充要求，继续执行不使用备注…",
                    "Optional note for a rewrite. Resuming does not use it…")
                : tr(
                    "备注（可选）：补充修改说明、实现要求或复核边界…", "Optional note: add fix instructions or review constraints…"),
            notice: notice,
            rewriteTitle: tr("重新写整个方案", "Rewrite Entire Plan"),
            isDisabled: store.submitting.contains(store.room),
            onSelect: onSelect, onFix: store.retryBlockedTasks,
            onResume: resume, onRewrite: store.rewritePlan)
    }

    private var notice: String {
        if plan.canResume {
            return tr(
                "已完成的任务会保留。继续后，成员可以读取项目中已跟踪的源码，但只能修改所列文件。旧工作树中未确认的文件会另行保存，不计入交付。",
                "Finished tasks are kept. After you resume, members can read the tracked source files of this project but change only the listed files. Unconfirmed files in the old worktree are kept separately and are not part of the delivery."
            )
        }
        guard !plan.blockedTasks.isEmpty else { return "" }
        return tr(
            "重试时，成员可以读取项目中已跟踪的源码，但只能修改所列文件。",
            "On a retry, members can read the tracked source files of this project but change only the listed files.")
    }

    private var title: String {
        if plan.canResume {
            return plan.status == "stopped"
                ? tr("计划已停止 · 可以继续执行", "Plan stopped · You can resume it")
                : tr("计划未能继续 · 处理后可以继续执行", "Plan could not go on · Resume it once the cause is fixed")
        }
        return switch plan.blockedTasks.isEmpty ? plan.status : "blocked" {
        case "blocked": tr("复核未通过 · 选择处理方式", "Review did not pass · Choose how to proceed")
        case "stopped": tr("计划已停止 · 可以重新写方案", "Plan stopped · You can rewrite it")
        default: tr("计划未能完成 · 可以重新写方案", "Plan did not complete · You can rewrite it")
        }
    }
}

extension PlanView {
    var needsRecovery: Bool { ["blocked", "failed", "stopped"].contains(status) }

    /// Tasks that wait for the user. A plan can also be stopped while one of its tasks is blocked.
    var blockedTasks: [String] {
        guard ["blocked", "stopped"].contains(status) else { return [] }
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

    /// What the team tried before the plan came to the user. Empty for plans without a record.
    func triedText(_ automation: AutomationView) -> String {
        let count = blockedTasks.reduce(0) { $0 + (progress[$1]?.attempts.count ?? 0) }
        guard count > 0 else { return "" }
        let used = "\(automation.repairsUsed)/\(automation.repairLimit)"
        return tr("已尝试 \(count) 稿，本计划返工 \(used) 次。", "Attempts so far: \(count). Repairs in this plan: \(used).")
    }

    /// Other tasks build on the result of a task, so only one that nothing needs can be dropped.
    func canDrop(_ id: String) -> Bool {
        blockedTasks.contains(id) && !tasks.contains { $0.deps.contains(id) }
    }
}
