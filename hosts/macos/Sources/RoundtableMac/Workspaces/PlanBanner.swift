import SwiftUI

/// One line above the studio while a code plan is under way or waits for the user.
struct PlanBanner: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        if let state = PlanBannerState(plan: store.plan, isDrafting: store.isDrafting) {
            let automation = store.automation
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 10) {
                    if state.isWorking { WorkingDot() } else { Image(systemName: Workspace.plan.symbol) }
                    Text(state.title).fontWeight(.medium).lineLimit(1)
                    Badge(state.status, state.needsUser ? \.warn : state.isWorking ? \.good : \.neutral)
                    Spacer(minLength: 6)
                    Button(state.action, systemImage: "arrow.right") { store.workspace = .plan }
                        .rtButton(state.needsUser ? .primary : .secondary)
                }
                // Right after a click, the engine may not have reported the new draft yet.
                if !store.isDrafting || automation.isAdvancing { AutomationLine(automation: automation) }
            }
            .card(needsAttention: state.needsUser, padding: 10)
        }
    }
}

/// Nil when the last plan is finished and needs nothing from the user.
struct PlanBannerState: Equatable {
    var title: String
    var status: String
    var action: String
    var needsUser: Bool
    var isWorking: Bool

    init?(plan: PlanView?, isDrafting: Bool) {
        let status = isDrafting ? "planning" : plan?.status ?? ""
        let attention = isDrafting ? nil : plan?.attention
        guard attention != nil || (!isDrafting && plan?.isHalfway == true) || ["planning", "running", "failed"].contains(status) else { return nil }
        let name = tr("代码执行计划", "Code plan")
        title = plan.map { $0.version > 0 ? "\(name) v\($0.version)" : name } ?? name
        self.status = attention == .awaitsMerge ? RoomStatus.awaitsMerge.label : Labels.planState(status)
        action = attention == .awaitsApproval ? tr("查看与审批", "Review and Approve") : tr("查看计划", "View Plan")
        needsUser = attention != nil || status == "failed"
        isWorking = ["planning", "running"].contains(status)
    }
}

/// Shown on the plan while the models write a draft, which takes minutes.
struct DraftingCard: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        let automation = store.automation
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                WorkingDot()
                Text(tr("正在起草计划", "Drafting plan")).fontWeight(.medium)
                Hint(tr("可以先切换到其他项目", "You can switch projects"))
                Spacer(minLength: 6)
                ActionButton(tr("停止起草", "Stop Drafting"), symbol: "stop.fill", kind: .danger, action: requestStop)
                    .disabled(!store.isOnline)
            }
            if automation.isAdvancing { AutomationLine(automation: automation) }
        }
        .card(padding: 10)
    }

    private func requestStop() {
        store.confirmation = ConfirmRequest(
            title: tr("停止起草？", "Stop drafting?"),
            message: tr("本次结果会丢弃，已消耗的额度不会退回。", "The draft will be discarded. Used quota cannot be refunded."),
            actionLabel: tr("停止起草", "Stop Drafting"),
            isDestructive: true, action: store.stopDraft)
    }
}
