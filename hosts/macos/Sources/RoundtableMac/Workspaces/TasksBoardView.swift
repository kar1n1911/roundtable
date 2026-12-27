import SwiftUI

/// 「任务看板」: the room's shared tasks, as a board or as a list.
struct TasksBoardView: View {
    enum Layout: String, CaseIterable { case board = "看板", list = "列表" }

    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var snapshot: RoomSnapshot
    @AppStorage("rt.mac.taskLayout") private var layout = Layout.board
    @State private var onlyMine = false

    var body: some View {
        let tasks = snapshot.tasks.filter { !onlyMine || $0.isMine }
        PageLayout(maxWidth: 1280) {
            HStack {
                GlassPills(
                    "显示方式", selection: $layout, options: Layout.allCases
                ) { $0.rawValue }
                Toggle("只看我负责的", isOn: $onlyMine).toggleStyle(.checkbox)
                Spacer()
                if tasks.isEmpty { Hint(snapshot.tasks.isEmpty ? "还没有任务。" : "没有你负责的任务。") }
            }
            if layout == .board {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(BoardColumn.allCases) { column in
                        VStack(alignment: .leading, spacing: 10) { section(column, tasks) }
                            .frame(maxWidth: .infinity, alignment: .topLeading)
                    }
                }
            } else {
                ForEach(BoardColumn.allCases) { section($0, tasks) }
            }
        } footer: {
            if store.isRoomBusy { Hint("研究或计划进行中，任务暂不可改。").floatingNote() } else { TaskComposer() }
        }
    }

    @ViewBuilder
    private func section(_ column: BoardColumn, _ tasks: [BoardTask]) -> some View {
        let matching = tasks.filter { $0.state == column.rawValue }
        HStack {
            Heading(column.label, size: 15)
            Spacer()
            Text("\(matching.count)").font(theme.small.monospacedDigit()).foregroundStyle(theme.muted)
        }
        Divider()
        ForEach(matching) { TaskCard(task: $0, isLocked: store.isRoomBusy || !snapshot.online) }
    }
}

private struct TaskCard: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var task: BoardTask
    var isLocked: Bool
    @State private var noteOperation: TaskOperation?
    @State private var showsResult = false

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack {
                Text("#\(task.id)")
                Spacer()
                Text(task.isMine ? "我" : task.owner ?? "待分配").lineLimit(1)
            }
            .font(theme.mono)
            .foregroundStyle(theme.muted)
            Text(task.title)
                .foregroundStyle(task.state == "done" ? theme.muted : theme.ink)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            if let result = task.result, !result.isEmpty {
                DisclosureGroup("提交说明", isExpanded: $showsResult) {
                    Text(result).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 5)
                }
                .onAppear { showsResult = task.state == "review" }
            }
            if !isLocked, !task.operations.isEmpty {
                FlowLayout {
                    ForEach(task.operations, id: \.self) { operation in
                        ActionButton(operation.label, kind: operation.isMainStep ? .primary : .secondary) {
                            try await start(operation)
                        }
                    }
                }
            }
        }
        .card(needsAttention: task.state == "review" && !task.isMine, padding: 12, isSolid: true)
        .sheet(item: $noteOperation) { TaskNoteSheet(task: task, operation: $0) }
    }

    private func start(_ operation: TaskOperation) async throws {
        let command = StudioCommand.discussion(
            .transitionTask(room: store.room, id: task.id, operation: operation, note: ""))
        if operation.notePrompt != nil {
            noteOperation = operation
        } else if let warning = operation.warning {
            store.confirmation = ConfirmRequest(
                title: "\(operation.label)任务 #\(task.id)？", message: warning, actionLabel: operation.label,
                isDestructive: true
            ) { try await store.execute(command) }
        } else {
            try await store.execute(command)
        }
    }
}

extension TaskOperation: Identifiable {
    var id: String { rawValue }
}

/// Collects the evidence of a submission or the reason for sending work back.
private struct TaskNoteSheet: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.rtTheme) private var theme
    var task: BoardTask
    var operation: TaskOperation
    @State private var note = ""
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Heading("\(operation.label) · #\(task.id)", size: 18)
            Hint(task.title)
            ComposerEditor(text: $note, placeholder: operation.notePrompt ?? "", minHeight: 90)
                .padding(8)
                .background(theme.raised, in: .rect(cornerRadius: theme.controlRadius))
                .overlay(RoundedRectangle(cornerRadius: theme.controlRadius).strokeBorder(theme.line))
            if let failure { Warning(failure) }
            HStack {
                Spacer()
                Button("取消") { dismiss() }.rtButton().keyboardShortcut(.cancelAction)
                Button(operation.label, action: submit)
                    .rtButton(.primary)
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(note.trimmed.isEmpty)
            }
        }
        .padding(22)
        .frame(width: 460)
    }

    private func submit() {
        let command = DiscussionCommand.transitionTask(
            room: store.room, id: task.id, operation: operation, note: note.trimmed)
        Task {
            do {
                try await store.execute(.discussion(command))
                dismiss()
            } catch { failure = error.localizedDescription }
        }
    }
}

private struct TaskComposer: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        @Bindable var store = store
        HStack(alignment: .bottom) {
            ComposerEditor(text: $store.draft.taskTitle, placeholder: "输入任务说明…", minHeight: 26)
            ActionButton("发布任务", symbol: "plus", kind: .primary) {
                let room = store.room
                let title = store.draft.taskTitle.trimmed
                guard !title.isEmpty else { throw UserError("请先输入任务说明") }
                try await store.execute(.discussion(.createTask(room: room, title: title)))
                store.clearSent(\.taskTitle, title, in: room)
            }
            .keyboardShortcut(.return, modifiers: .command)
            .disabled(!store.isOnline)
        }
        .floatingBar()
    }
}
