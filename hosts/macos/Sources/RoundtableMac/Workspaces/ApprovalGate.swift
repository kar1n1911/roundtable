import SwiftUI

/// Nothing runs before the user approves exactly the draft shown here, unless the settings allow it.
struct ApprovalGate: View {
    @Environment(StudioStore.self) private var store
    var plan: PlanView

    var body: some View {
        let automation = store.automation
        let repairs = automation.isEnabled ? 3 : 1
        VStack(alignment: .leading, spacing: 10) {
            Heading(tr("等你批准", "Awaiting your approval"))
            DraftReviewNote(automation: automation, specHash: plan.specHash)
            Hint(
                tr(
                    "批准后，成员可以读取项目中已跟踪的源码（不含 .env 等保留文件），并把源码、改动和测试日志发送给对应模型，但只能修改所列文件。测试以你的本机权限运行，新代码可访问本机和网络。",
                    "After you approve, members can read the tracked source files of this project, except reserved files such as .env, and send source code, changes and test logs to their models. They can change only the listed files. Tests run with your local permissions, and new code can access this machine and the network. "
                )
                    + tr(
                        "改动只写入隔离副本，完成后提交到新的本地分支，不会自动推送或合并。",
                        "Changes are written only to isolated copies and then committed to a new local branch. Nothing is pushed or merged automatically."
                    ))
            Hint(
                tr(
                    "批准也包含任务内的自动返工：检查或复核未通过时，每项任务最多返工 \(repairs) 次，仍不通过才交给你。",
                    "Approval also covers automatic repairs. When checks or a review fail, the limit per task is \(repairs). After that the task comes back to you."
                ))
            if plan.specHash.isEmpty {
                Warning(tr("草案缺少校验值，暂时不能批准，请重新起草。", "Missing draft checksum. Draft again before approving."))
            }
            ActionButton(
                tr("批准并执行 v\(plan.version)", "Approve and Run v\(plan.version)"), symbol: "checkmark.seal",
                kind: .primary
            ) { try await store.approve(plan) }
            .disabled(plan.specHash.isEmpty || !store.isOnline)
            if automation.isEnabled, !automation.allowsAutoApprove {
                HStack(spacing: 6) {
                    Hint(tr("自动模式会在这里停一次，等你批准。", "Auto mode stops here once for your approval."))
                    SettingsTabButton(tab: .seats) { Text(tr("设置免人工批准", "Set Up Automatic Approval")) }
                        .rtButton(.ghost)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(needsAttention: true)
    }
}

/// What the second model said about the draft that waits for approval.
private struct DraftReviewNote: View {
    @Environment(\.rtTheme) private var theme
    var automation: AutomationView
    var specHash: String

    var body: some View {
        // A review counts only for exactly the draft it read.
        if let review = automation.review, review.specHash == specHash {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(tr("独立审稿", "Independent review")).fontWeight(.medium)
                    Badge(review.verdict.label, review.verdict.tone)
                    Hint([review.reviewer, review.model].filter { !$0.isEmpty }.joined(separator: " · "))
                }
                if !review.notes.isEmpty { StepTextView(review.notes) }
                if review.isSensitive {
                    Warning(
                        tr("涉及 CI、发布或部署配置，只能由你批准。", "Touches CI, release or deployment files, so only you can approve it."))
                }
            }
            .padding(.leading, 11)
            .overlay(alignment: .leading) { Rectangle().fill(theme.line).frame(width: 2) }
        } else if automation.isEnabled {
            Hint(
                tr(
                    "这份草案没有经过独立审稿：起草时未开自动模式，或没有第二个可确认的模型。",
                    "This draft had no independent review: auto mode was off while it was written, or no second model could be identified."
                ))
        }
    }
}
