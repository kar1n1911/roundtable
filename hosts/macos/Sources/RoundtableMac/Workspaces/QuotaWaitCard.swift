import SwiftUI

/// Work that waits for quota: who ran out, when it goes on, what was kept, and the ways to decide.
struct QuotaWaitCard<Actions: View>: View {
    var wait: QuotaWait
    /// Further buttons, such as the one that cancels the work.
    @ViewBuilder var actions: Actions

    var body: some View {
        QuotaWaitBody(wait: wait) { actions }.card(needsAttention: wait.state == .needsUser)
    }
}

extension QuotaWaitCard where Actions == EmptyView {
    init(wait: QuotaWait) { self.init(wait: wait) { EmptyView() } }
}

/// Without a frame, for places that have their own.
struct QuotaWaitBody<Actions: View>: View {
    @Environment(StudioStore.self) private var store
    var wait: QuotaWait
    @ViewBuilder var actions: Actions

    var body: some View {
        let line = wait.line(autoResume: store.snapshot?.autoResumeQuota)
        VStack(alignment: .leading, spacing: 8) {
            Heading(wait.title, size: 15)
            if wait.state == .needsUser { Warning(line) } else { Hint(line) }
            if !wait.keptText.isEmpty { Hint(wait.keptText) }
            if wait.state != .resuming { controls }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var controls: some View {
        FlowLayout(spacing: 8) {
            ActionButton(tr("立即继续", "Resume Now"), symbol: "arrow.right", kind: .primary) { try await store.resume(wait) }
            ReplaceMenu(wait: wait)
            // Otherwise nothing goes on by itself that could be stopped.
            if wait.resumeAtMs != nil {
                ActionButton(tr("停止等待", "Stop Waiting")) { try await store.stopWaiting(wait) }
                    .help(
                        tr(
                            "不再自动继续，已完成的部分保留，可以随时手动继续",
                            "Turns off automatic resuming for this work. What is finished is kept, and you can resume at any time"))
            }
            actions
        }
        .disabled(!store.isOnline || store.submitting.contains(store.room))
    }
}

private struct ReplaceMenu: View {
    @Environment(StudioStore.self) private var store
    var wait: QuotaWait

    var body: some View {
        let choices = store.replacements(for: wait)
        if !choices.isEmpty {
            Menu(tr("换成员…", "Replace Member…")) {
                ForEach(choices) { choice in
                    Button(choice.label) { store.requestReplacement(wait, by: choice.id) }
                }
            }
            .menuStyle(.button)
            .rtButton()
            .fixedSize()
        }
    }
}

/// A draft or plan that waits. When its basis has changed, it can be written again.
struct PlanWaitBody: View {
    @Environment(StudioStore.self) private var store
    var wait: QuotaWait

    var body: some View {
        QuotaWaitBody(wait: wait) {
            if wait.state == .needsUser, store.project != nil {
                ActionButton(tr("重新起草", "Redraft"), symbol: "pencil", action: store.rewritePlan)
            }
        }
    }
}

/// A convergence run that waits. It can also be given up here.
struct RunWaitCard: View {
    @Environment(StudioStore.self) private var store
    var run: RunSnapshot
    var waiting: RunWaiting

    var body: some View {
        if let wait = store.snapshot?.wait(for: run) {
            QuotaWaitCard(wait: wait) { cancel }
        } else {
            // The record can be lost, and the run has to be cancellable even then.
            HStack {
                Hint(tr("\(waiting.who) 额度已用完", "\(waiting.who) is out of quota"))
                Spacer(minLength: 6)
                cancel
            }
            .card()
        }
    }

    private var cancel: some View {
        ActionButton(tr("取消运行", "Cancel Run"), symbol: "stop.fill", kind: .danger) { store.requestCancelRun() }
            .disabled(!store.isOnline || store.stoppingControls.contains(store.room))
    }
}

/// Whether interrupted work goes on by itself. It applies to all projects.
struct AutoResumeCard: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        if let isEnabled = store.snapshot?.autoResumeQuota {
            // The engine decides: the box changes once it has accepted the setting.
            let selection = Binding(
                get: { isEnabled }, set: { value in store.perform { try await store.setAutoResume(value) } })
            VStack(alignment: .leading, spacing: 5) {
                Toggle(
                    tr("额度恢复后自动继续（6 小时内）", "Resume automatically when quota returns (within 6 hours)"), isOn: selection
                )
                .toggleStyle(.checkbox)
                Hint(
                    tr(
                        "对所有项目生效，默认开启。起草、计划、收敛和研究因额度中断后，从保留的进度接着做，不扩大已批准的范围。恢复时间超过 6 小时，或项目、计划、成员有变化时，等你点击继续。",
                        "Applies to all projects and is on by default. Drafts, plans, convergence runs and studies that ran out of quota pick up from the saved progress, within what you approved. If the quota takes more than 6 hours to return, or the project, plan or members changed, the work waits for you."
                    ))
            }
            .disabled(!store.isOnline || store.submitting.contains(store.room))
            .frame(maxWidth: .infinity, alignment: .leading)
            .card()
        }
    }
}
