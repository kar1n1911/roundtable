import SwiftUI

/// Floats above every workspace while the open room has a study, a draft or a plan in progress.
struct LiveIsland: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        ZStack {
            if store.isDrafting {
                island(
                    tr("正在起草计划", "Drafting plan"), detail: tr("可以先切换到其他项目", "You can switch projects"), workspace: .plan
                ) {
                    ActionButton(tr("停止起草", "Stop Drafting"), symbol: "stop.fill", kind: .danger, action: requestStop)
                        .disabled(!store.isOnline)
                }
            } else if let study = store.study, study.isActive {
                island(Labels.phase(study.phase), detail: study.question.shortened(to: 40), workspace: .research) {
                    ElapsedTime(study: study)
                }
            } else if let plan = store.plan, plan.status == "running" {
                island(
                    tr("计划 v\(plan.version) 执行中", "Running plan v\(plan.version)"), detail: plan.goal.shortened(to: 40),
                    workspace: .plan
                ) { EmptyView() }
            }
        }
        .animation(.spring(duration: 0.4), value: store.isRoomLocked)
    }

    private func island(
        _ title: String, detail: String, workspace: Workspace, @ViewBuilder trailing: () -> some View
    ) -> some View {
        HStack(spacing: 10) {
            Button {
                store.workspace = workspace
            } label: {
                HStack(spacing: 8) {
                    WorkingDot()
                    Text(title).fontWeight(.semibold).fixedSize()
                    Text(detail).foregroundStyle(theme.muted).lineLimit(1)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .help(tr("前往\(workspace.title)", "Go to \(workspace.title)"))
            trailing()
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 40)
        .liquidGlass(in: .capsule, tint: theme.surface.opacity(0.5), isInteractive: true)
        .frame(maxWidth: 560)
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .transition(.move(edge: .top).combined(with: .opacity))
    }

    private func requestStop() {
        store.confirmation = ConfirmRequest(
            title: tr("停止起草？", "Stop drafting?"),
            message: tr("本次结果会丢弃，已消耗的额度不会退回。", "The draft will be discarded. Used quota cannot be refunded."),
            actionLabel: tr("停止起草", "Stop Drafting"),
            isDestructive: true, action: store.stopDraft)
    }
}
