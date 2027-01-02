import SwiftUI

/// The only place for input: about the project, or about the stage picked in the flow.
struct OmniComposerView: View {
    @Environment(StudioStore.self) private var store
    var run: RunSnapshot?
    var target: Evidence?
    var onClear: () -> Void

    var body: some View {
        if store.controlRunning {
            RunningBar()
            // The engine explains and changes only runs that have ended.
        } else if let run, run.waiting == nil, let stage = target.flatMap(run.target) {
            StageComposer(stage: stage, onClear: onClear)
        } else if store.draft.editingPlan, store.plan?.status == "draft" {
            PlanComposer()
        } else {
            ProjectComposer(isFirst: run == nil)
        }
    }
}

private struct RunningBar: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        HStack(spacing: 9) {
            WorkingDot()
            Text(store.liveControls[store.room] ?? tr("正在收敛", "Converging")).lineLimit(1)
            Hint(tr("切换项目不会中止", "Switching projects does not stop it"))
            Spacer(minLength: 6)
            ActionButton(tr("停止运行", "Stop Run"), symbol: "stop.fill", kind: .danger) {
                try await store.submitControl(.stop)
            }
            .disabled(!store.isOnline || store.stoppingControls.contains(store.room))
        }
        .floatingBar()
    }
}

private struct ProjectComposer: View {
    @Environment(StudioStore.self) private var store
    var isFirst: Bool

    private static var starters: [String] {
        [
            tr("一个把会议录音整理成待办的小工具", "A small tool that turns meeting recordings into to-dos"),
            tr("给小团队用的轻量库存和订单系统", "A light inventory and order system for small teams"),
            tr("一个比较多份合同差异的命令行程序", "A command-line tool that compares several contracts"),
        ]
    }

    var body: some View {
        @Bindable var store = store
        let isEmpty = store.draft.controlGoal.trimmed.isEmpty
        let hasProject = store.project != nil
        let isUntouched = hasProject && isFirst
        let quota = tr("会消耗所选模型账号的额度（⌘↩）", "Uses quota of the selected models (⌘↩)")
        ComposerBox(
            text: $store.draft.controlGoal, placeholder: placeholder(isUntouched, hasProject),
            focusesOnAppear: store.isNewIdea
        ) {
            if isFirst, !hasProject, isEmpty { starters }
        } tools: {
            SeatChips()
            AutoModeSwitch()
        } actions: {
            if isUntouched {
                if !isEmpty {
                    ActionButton(tr("作为新目标执行", "Run as New Goal")) { try await submit(.start) }
                        .disabled(!store.canStart)
                }
                ActionButton(tr("分析项目", "Analyze Project"), symbol: "arrow.up", kind: .primary) { try await submit(.analyze) }
                    // Without a focus, only a click analyzes the project: a shortcut must not spend quota by accident.
                    .keyboardShortcut(isEmpty ? nil : KeyboardShortcut(.return, modifiers: .command))
                    .disabled(!store.canStart)
                    .help(quota)
            } else {
                ActionButton(tr("开始收敛", "Start"), symbol: "arrow.up", kind: .primary) { try await submit(.start) }
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!store.canStart || isEmpty)
                    .help(quota)
            }
        }
    }

    private var starters: some View {
        FlowLayout(spacing: 6) {
            ForEach(Self.starters, id: \.self) { idea in
                Button(idea) { store.draft.controlGoal = idea }.rtButton()
            }
        }
    }

    private func placeholder(_ isUntouched: Bool, _ hasProject: Bool) -> String {
        if isUntouched { return tr("想重点了解什么？留空则分析整个项目，也可以直接写新目标", "What should the analysis focus on? Leave empty for everything, or write a new goal") }
        return isFirst && !hasProject
            ? tr("描述想做的东西：给谁用，解决什么问题", "Describe what you want to build: who it is for and what it solves")
            : tr("写下新目标，几个模型会独立作答，再收敛成一个结果", "Write a new goal. Models answer independently, then converge on one result")
    }

    private func submit(_ action: StudioStore.ControlAction) async throws {
        try await store.submitControl(action, text: store.draft.controlGoal)
    }
}

/// Asks about a stage or changes it. The text decides nothing, the button does.
private struct StageComposer: View {
    @Environment(StudioStore.self) private var store
    var stage: StageTarget
    var onClear: () -> Void

    var body: some View {
        let text = Binding(
            get: { store.draft.stageTexts[stage.draftKey] ?? "" }, set: { store.draft.stageTexts[stage.draftKey] = $0 })
        let isBlocked = !store.isOnline || store.controlPending.contains(store.room)
        let cannotAsk = isBlocked || store.explaining.contains(store.room)
        let isEmpty = text.wrappedValue.trimmed.isEmpty
        ComposerBox(text: text, placeholder: tr("追问这一阶段，或写下想怎么改", "Ask about this stage, or describe a change")) {
            FlowLayout(spacing: 6) {
                TargetChip(title: tr("针对：", "About: ") + stage.title.shortened(to: 40), onClear: onClear)
                ForEach(
                    [tr("为什么这样取舍？", "Why this trade-off?"), tr("有哪些边界风险？", "What are the edge-case risks?")], id: \.self
                ) { question in
                    ActionButton(question) { try await store.submitControl(.explain(stage), text: question, withFiles: false) }
                        .disabled(cannotAsk)
                }
            }
        } tools: {
            if !isEmpty { Hint(tr("修改：", "Modify: ") + stage.impact) }
        } actions: {
            ActionButton(tr("按此修改重算", "Modify & Re-run"), symbol: "arrow.clockwise") {
                try await store.submitControl(.revise(stage), text: text.wrappedValue)
            }
            .disabled(isBlocked || isEmpty)
            .help(stage.impact + tr("原来的结果会保留。", " The previous result is kept."))
            ActionButton(tr("追问解释", "Explain"), symbol: "questionmark.bubble", kind: .primary) {
                try await store.submitControl(.explain(stage), text: text.wrappedValue)
            }
            .keyboardShortcut(.return, modifiers: .command)
            .disabled(cannotAsk || isEmpty || store.isPaletteOpen)
            .help(tr("由一位成员只读作答，不改变结果（⌘↩）", "One member answers read-only. The result does not change (⌘↩)"))
        }
    }
}

private struct PlanComposer: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        @Bindable var store = store
        ComposerBox(
            text: $store.draft.change, placeholder: tr("如何调整草案？", "How should the draft change?"), takesFiles: false
        ) {
            TargetChip(title: tr("修订代码计划", "Revise code plan")) { store.draft.editingPlan = false }
            if let question = store.plan?.question, !question.isEmpty { Text(question) }
        } tools: {
        } actions: {
            ActionButton(tr("重新起草", "Redraft"), kind: .primary) {
                store.workspace = .plan
                store.draft.editingPlan = false
                try await store.reviseDraft()
            }
            .keyboardShortcut(.return, modifiers: .command)
            .disabled(!store.isOnline || store.isRoomLocked || store.draft.change.trimmed.isEmpty)
        }
    }
}

private struct TargetChip: View {
    var title: String
    var onClear: () -> Void

    var body: some View {
        Button(action: onClear) {
            HStack(spacing: 6) {
                Text(title).lineLimit(1)
                Image(systemName: "xmark").imageScale(.small)
            }
        }
        .rtButton()
        .help(tr("改为针对整个项目", "Back to the whole project"))
    }
}
