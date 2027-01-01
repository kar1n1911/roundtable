import SwiftUI

/// Inspect and approve a draft created from Studio.
struct PlanWorkspaceView: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot

    var body: some View {
        let plan = PlanView(snapshot)
        let isDrafting = store.isDrafting
        if let project = snapshot.project {
            ScrollViewReader { proxy in
                PageLayout {
                    HStack {
                        Button(tr("返回工作台", "Back to Studio"), systemImage: "arrow.left") {
                            store.workspace = .convergence
                        }
                        .rtButton()
                        .keyboardShortcut("[", modifiers: .command)
                        .help(tr("返回工作台 ⌘[", "Back to Studio ⌘["))
                        Label(project.name, systemImage: "folder").fontWeight(.medium)
                        Spacer()
                        OpenInMenu(url: project.url, apps: ProjectApp.installed)
                    }
                    if isDrafting { DraftingCard() }
                    if StudyView(snapshot)?.isActive == true, plan?.status != "running" {
                        Hint(tr("独立研究结束后可生成或修订计划。", "Draft or revise plans after research finishes."))
                    }
                    if let plan {
                        PlanHeader(plan: plan)
                        if plan.status == "draft", !isDrafting { ApprovalGate(plan: plan, project: project) }
                        if plan.needsRecovery, !isDrafting {
                            PlanRecoveryCard(plan: plan) { id in
                                withAnimation { proxy.scrollTo(id, anchor: .center) }
                            }
                        }
                        if plan.status == "done" { PlanDeliveryView(plan: plan, project: project) }
                        if !plan.tasks.isEmpty {
                            PlanTasksView(plan: plan) { id in
                                withAnimation { proxy.scrollTo(id, anchor: .center) }
                            }
                            .id("\(snapshot.room)/\(plan.version)/\(plan.specHash)")
                        }
                    }
                    if !isDrafting, plan?.status == "draft" {
                        Button(tr("在工作台修订草案", "Revise Draft in Studio")) {
                            store.draft.editingPlan = true
                            store.workspace = .convergence
                        }.rtButton()
                    } else if !isDrafting, plan?.isReplaceable ?? true {
                        Button(tr("前往工作台，从统一成果起草计划", "Open Studio to draft from a unified result")) {
                            store.workspace = .convergence
                        }.rtButton()
                    }
                }
            }
        } else {
            ContentUnavailableView {
                Label(tr("计划需要一个 Git 项目", "Plans require a Git project."), systemImage: "folder.badge.questionmark")
            } description: {
                Text(
                    tr(
                        "打开项目目录后，圆桌可以把想法变成任务，在隔离副本中实现。",
                        "Open a project to turn ideas into tasks and implement them in isolated copies."))
            } actions: {
                ActionButton(tr("打开目录…", "Open Folder…"), symbol: "folder", kind: .primary, action: store.chooseProject)
            }
        }
    }
}

private struct PlanHeader: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var plan: PlanView

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(tr("计划 v\(plan.version)", "Plan v\(plan.version)")).font(theme.small.monospacedDigit())
                    .foregroundStyle(theme.muted)
                Badge(
                    Labels.planState(plan.status),
                    ["draft", "blocked", "failed"].contains(plan.status) ? \.warn : \.good)
                if !plan.forecast.isEmpty { Badge(plan.forecast) }
                Spacer()
                if plan.status == "running" {
                    ActionButton(tr("停止执行", "Stop Execution"), symbol: "stop.fill", kind: .danger, action: requestStop)
                }
            }
            goal.textSelection(.enabled)
            if !plan.constraints.trimmed.isEmpty { constraints }
            if !plan.error.isEmpty { Warning(Labels.diagnostic(plan.error)) }
            if !plan.notice.isEmpty { Hint(plan.notice) }
            if !plan.originalIdea.isEmpty, plan.goal != plan.originalIdea {
                DisclosureGroup(tr("最初的想法", "Original idea")) {
                    Text(plan.originalIdea)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 5)
                }
                .foregroundStyle(theme.muted)
            }
        }
    }

    /// A sentence is a title. A goal of a paragraph is set as text.
    @ViewBuilder private var goal: some View {
        let text = plan.goal.trimmed.isEmpty ? plan.originalIdea.trimmed : plan.goal.trimmed
        if text.count > 120 || text.contains(where: \.isNewline) || StepText.hasSteps(StepText.split(text)) {
            StepTextView(text)
                .font(theme.textFont(16, weight: .medium))
                .accessibilityAddTraits(.isHeader)
        } else {
            Heading(text, size: 21)
        }
    }

    @ViewBuilder private var constraints: some View {
        let text = plan.constraints
        if text.contains(where: \.isNewline) || StepText.hasSteps(StepText.split(text)) {
            VStack(alignment: .leading, spacing: 5) {
                Text(tr("约束", "Constraints")).fontWeight(.medium)
                StepTextView(text)
            }
            .font(theme.small)
            .foregroundStyle(theme.muted)
        } else {
            Hint(tr("约束 · \(text)", "Constraints · \(text)"))
        }
    }

    private func requestStop() {
        store.confirmation = ConfirmRequest(
            title: tr("停止当前计划？", "Stop this plan?"),
            message: tr("已发出的请求可能继续运行。", "Requests already sent may keep running."),
            actionLabel: tr("停止执行", "Stop Execution"), isDestructive: true
        ) { try await store.execute(.plan(.stop(room: store.room))) }
    }
}

/// Nothing runs before the user approves exactly the draft shown here.
private struct ApprovalGate: View {
    @Environment(StudioStore.self) private var store
    var plan: PlanView
    var project: ProjectRef

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Heading(tr("等你批准", "Awaiting your approval"))
            Hint(
                tr(
                    "批准后，成员会把所列源码、改动和测试日志发送给对应模型，并以你的本机权限运行测试，新代码可访问本机和网络。",
                    "Approval sends the listed source files, changes and test logs to the selected models. Tests run with your privileges. New code can access this Mac and the network. "
                )
                    + tr(
                        "改动只写入隔离副本，完成后提交到新的本地分支，不会自动推送或合并。",
                        "Changes stay in isolated copies and go to a new local branch. Nothing is pushed or merged automatically."
                    ))
            if plan.specHash.isEmpty {
                Warning(tr("草案缺少校验值，暂时不能批准，请重新起草。", "Missing draft checksum. Draft again before approving."))
            }
            ActionButton(
                tr("批准并执行 v\(plan.version)", "Approve and Run v\(plan.version)"), symbol: "checkmark.seal",
                kind: .primary
            ) {
                try await store.execute(
                    .plan(
                        .approve(
                            room: store.room, repo: project.path, version: plan.version, specHash: plan.specHash)))
            }
            .disabled(plan.specHash.isEmpty || !store.isOnline)
        }
        .card(needsAttention: true)
    }
}
