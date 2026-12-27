import SwiftUI

/// 「计划 · 交付」: turn an idea into a draft, revise it in words, approve it, take the delivery.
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
                        Label(project.name, systemImage: "folder").fontWeight(.medium)
                        Spacer()
                        ProjectButtons(project: project)
                    }
                    if StudyView(snapshot)?.isActive == true, plan?.status != "running" {
                        Hint("独立研究结束后可生成或修订计划。")
                    }
                    if let plan {
                        PlanHeader(plan: plan)
                        if plan.status == "draft", !isDrafting { ApprovalGate(plan: plan, project: project) }
                        if plan.status == "done" { PlanDeliveryView(plan: plan, project: project) }
                        if !plan.tasks.isEmpty {
                            PlanTasksView(plan: plan) { id in
                                withAnimation { proxy.scrollTo(id, anchor: .center) }
                            }
                        }
                    }
                } footer: {
                    if !isDrafting, StudyView(snapshot)?.isActive != true {
                        if plan?.status == "draft" {
                            RevisionComposer(question: plan?.question ?? "")
                        } else if plan?.isReplaceable ?? true {
                            IdeaComposer()
                        }
                    }
                }
            }
        } else {
            ContentUnavailableView {
                Label("计划需要一个 Git 项目", systemImage: "folder.badge.questionmark")
            } description: {
                Text("打开项目目录后，圆桌可以把想法变成任务，在隔离副本中实现。")
            } actions: {
                ActionButton("打开目录…", symbol: "folder", kind: .primary, action: store.chooseProject)
            }
        }
    }
}

private struct ProjectButtons: View {
    var project: ProjectRef

    var body: some View {
        FlowLayout {
            ForEach(ProjectApp.installed) { app in
                ActionButton(app.label, kind: .ghost) { try await app.open(project.url) }
                    .help("用\(app.label)打开项目")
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
                Text("计划 v\(plan.version)").font(theme.small.monospacedDigit()).foregroundStyle(theme.muted)
                Badge(
                    Labels.planState(plan.status),
                    ["draft", "blocked", "failed"].contains(plan.status) ? \.warn : \.good)
                if !plan.forecast.isEmpty { Badge(plan.forecast) }
                Spacer()
                if plan.status == "running" {
                    ActionButton("停止执行", symbol: "stop.fill", kind: .danger, action: requestStop)
                }
            }
            Heading(plan.goal.isEmpty ? plan.originalIdea : plan.goal, size: 21).textSelection(.enabled)
            if !plan.constraints.isEmpty { Hint("约束 · \(plan.constraints)") }
            if !plan.error.isEmpty { Warning(plan.error) }
            if !plan.notice.isEmpty { Hint(plan.notice) }
            if !plan.goal.isEmpty, !plan.originalIdea.isEmpty, plan.goal != plan.originalIdea {
                DisclosureGroup("最初的想法") {
                    Text(plan.originalIdea)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 5)
                }
                .foregroundStyle(theme.muted)
            }
        }
    }

    private func requestStop() {
        store.confirmation = ConfirmRequest(
            title: "停止当前计划？", message: "已发出的请求可能继续运行。", actionLabel: "停止执行", isDestructive: true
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
            Heading("等你批准")
            Hint(
                "批准后，成员会把所列源码、改动和测试日志发送给对应模型，并以你的本机权限运行测试，新代码可访问本机和网络。"
                    + "改动只写入隔离副本，完成后提交到新的本地分支，不会自动推送或合并。")
            if plan.specHash.isEmpty { Warning("草案缺少校验值，暂时不能批准，请重新起草。") }
            ActionButton("批准并执行 v\(plan.version)", symbol: "checkmark.seal", kind: .primary) {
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
