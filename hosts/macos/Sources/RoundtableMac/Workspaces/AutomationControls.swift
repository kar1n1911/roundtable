import SwiftUI

/// The one switch for automatic mode. The studio and the plan page show the same.
struct AutoModeSwitch: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        let isEnabled = store.automation.isEnabled
        // The engine decides: the switch moves once it has accepted the change.
        let selection = Binding(get: { isEnabled }, set: { value in store.perform { try await store.setAutoMode(value) } })
        Toggle(tr("自动模式", "Auto Mode"), isOn: selection)
            .toggleStyle(.switch)
            .controlSize(.mini)
            .tint(theme.accent)
            .font(theme.small)
            .foregroundStyle(isEnabled ? theme.ink : theme.muted)
            .fixedSize()
            .frame(minHeight: 26)
            .disabled(!store.isOnline || store.submitting.contains(store.room))
            .help(help(isEnabled))
    }

    private func help(_ isEnabled: Bool) -> String {
        let text = tr(
            "自动独立审稿。检查或复核未通过时，保留上一稿自动返工，最多 3 次。在设置中允许免人工批准后，还会自动批准并执行。最终合入始终由你决定。",
            "Has a second model review each draft. When checks or a review fail, it keeps the last attempt and repairs it, up to 3 times. If you allow it in Settings, it also approves and runs plans. You always decide on the merge."
        )
        guard isEnabled else { return text }
        return text + "\n"
            + tr(
                "关闭后，自动推进的计划会在当前步骤结束时停下，可以随时继续。",
                "Turning it off stops an automatic plan after the current step. You can resume it at any time.")
    }
}

/// The setting that lets reviewed plans run without the user's approval. It applies to all projects.
struct AutoApproveCard: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        let selection = Binding(
            get: { store.automation.allowsAutoApprove }, set: { store.requestAutoApprove($0) })
        VStack(alignment: .leading, spacing: 5) {
            Toggle(tr("自动模式下免人工批准代码计划", "Let auto mode approve code plans without me"), isOn: selection)
                .toggleStyle(.checkbox)
            Hint(
                tr(
                    "对所有项目生效，默认关闭。系统级沙箱完成前，模型编写的检查脚本和项目测试会以你的本机权限运行。勾选后，经另一位独立模型审稿通过，且不含 CI、发布或部署配置的草案会自动批准并执行。最终合入仍由你决定。",
                    "Applies to all projects and is off by default. Until there is a system sandbox, check scripts written by models and project tests run with your privileges. When this is on, drafts that a second, independent model passed and that touch no CI, release or deployment files are approved and run automatically. You still decide on the merge."
                ))
        }
        .disabled(!store.isOnline || store.submitting.contains(store.room))
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }
}

/// One line of progress. It opens to show what the engine decided and why.
struct AutomationLine: View {
    @Environment(\.rtTheme) private var theme
    var automation: AutomationView

    var body: some View {
        let line = automation.statusLine
        let approval = automation.approvalText
        if approval.isEmpty, automation.log.isEmpty {
            if !line.isEmpty { Hint(line) }
        } else {
            DisclosureGroup {
                VStack(alignment: .leading, spacing: 5) {
                    if !approval.isEmpty { Text(approval).foregroundStyle(theme.ink) }
                    ForEach(Array(automation.log.enumerated()), id: \.offset) { Text(AutomationView.logText($0.element)) }
                    if automation.elapsedSeconds >= 1 {
                        let time = Labels.clock(automation.elapsedSeconds)
                        Text(tr("模型与检查用时 \(time)", "Time for models and checks: \(time)"))
                    }
                }
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 6)
            } label: {
                Text([line, tr("推进记录", "Activity log")].filter { !$0.isEmpty }.joined(separator: " · "))
                    .monospacedDigit()
            }
            .font(theme.small)
            .foregroundStyle(theme.muted)
        }
    }
}
