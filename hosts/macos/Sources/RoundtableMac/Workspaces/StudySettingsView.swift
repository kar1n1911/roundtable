import SwiftUI

/// Workflow, seats and recovery of the next round.
struct StudySettingsView: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot
    @State private var edited: WorkflowTemplate?

    var body: some View {
        @Bindable var store = store
        let setup = store.draft.setup
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Picker(tr("工作流", "Workflow"), selection: workflowSelection) {
                    Text(tr("自由研究", "Open research")).tag("")
                    ForEach(store.workflows) {
                        Text($0.builtin ? $0.displayCopy.name : tr("我的 · \($0.name)", "Mine · \($0.name)")).tag($0.id)
                    }
                }
                Button(tr("编辑…", "Edit…")) { edited = setup.completedWorkflow?.displayCopy }
                    .disabled(setup.workflow == nil)
                Button(tr("新建…", "New…")) { edited = WorkflowTemplate() }
            }
            if let workflow = setup.workflow?.displayCopy {
                Hint(workflow.mode.explanation)
                Hint(
                    tr(
                        "材料 · \(workflow.requirement)\(workflow.minFiles > 0 ? "，至少 \(workflow.minFiles) 份" : "")",
                        "Materials · \(workflow.requirement)\(workflow.minFiles > 0 ? ", minimum: \(workflow.minFiles)" : "")"
                    ))
            }
            Toggle(tr("失败后自动恢复", "Retry automatically"), isOn: $store.draft.setup.recover)
            Toggle(tr("手动选择本轮成员", "Choose members manually"), isOn: isManual)
            if setup.manualSeats != nil {
                FlowLayout(spacing: 12) {
                    ForEach(snapshot.enabledMembers) { Toggle($0.who, isOn: isSelected($0.who)) }
                }
            }
            let missing = setup.unavailableSeats(in: snapshot)
            if !missing.isEmpty {
                Warning(
                    tr(
                        "缺少席位 \(missing.joined(separator: "、"))，请重新选择。",
                        "Missing seats: \(missing.joined(separator: ", ")). Select again."))
            }
        }
        .toggleStyle(.checkbox)
        .padding(16)
        .frame(width: 490)
        .sheet(item: $edited) { WorkflowEditorSheet(workflow: $0) }
    }

    private var workflowSelection: Binding<String> {
        Binding(get: { store.draft.setup.workflow?.id ?? "" }) { id in
            let template = store.workflows.first { $0.id == id }
            store.draft.setup = template.map(StudySetup.init(workflow:)) ?? StudySetup()
        }
    }

    private var isManual: Binding<Bool> {
        Binding(get: { store.draft.setup.manualSeats != nil }) {
            store.draft.setup.manualSeats = $0 ? snapshot.enabledMembers.map(\.who) : nil
        }
    }

    private func isSelected(_ who: String) -> Binding<Bool> {
        Binding(get: { store.draft.setup.manualSeats?.contains(who) == true }) { isOn in
            var seats = store.draft.setup.manualSeats ?? []
            seats.removeAll { $0 == who }
            store.draft.setup.manualSeats = isOn ? seats + [who] : seats
        }
    }
}

/// Edits a workflow template. A built-in one is saved as a copy.
struct WorkflowEditorSheet: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var workflow: WorkflowTemplate
    @State private var failure: String?
    @State private var asksToDelete = false

    var body: some View {
        let isOwn = !workflow.id.isEmpty && !workflow.builtin
        VStack(alignment: .leading, spacing: 12) {
            Heading(workflow.id.isEmpty ? tr("新建工作流", "New Workflow") : tr("编辑工作流", "Edit Workflow"), size: 18)
            field(tr("模板名称", "Template name"), tr("输入新名称可另存", "Use a new name to save a copy"), $workflow.name)
            field(tr("研究目标", "Research goal"), tr("每轮都会附加的研究要求", "Instructions for every round"), $workflow.brief)
            field(
                tr("材料说明", "Materials"), tr("说明需要哪些文件或项目资料", "Required files or project information"),
                $workflow.requirement)
            field(
                tr("交付格式", "Output format"), tr("报告结构、语言和验收要求", "Report structure, language and acceptance criteria"),
                $workflow.output)
            HStack {
                Picker(tr("研究阶段", "Research phases"), selection: $workflow.mode) {
                    ForEach(WorkflowMode.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                Stepper(
                    tr("最少附件数 \(workflow.minFiles)", "Minimum attachments: \(workflow.minFiles)"),
                    value: $workflow.minFiles, in: 0...6)
            }
            Hint(
                tr(
                    "同时保存选席、预算和恢复设置，不保存附件和输入内容。",
                    "Saves seats, budget and retry settings. Excludes files and input text."))
            if let failure { Warning(failure) }
            HStack {
                if isOwn {
                    Button(tr("删除模板…", "Delete Template…")) { asksToDelete = true }.rtButton(.danger)
                }
                Spacer()
                Button(tr("取消", "Cancel")) { dismiss() }.rtButton().keyboardShortcut(.cancelAction)
                Button(isOwn ? tr("保存模板", "Save Template") : tr("另存为我的模板", "Save as My Template")) { submit(save) }
                    .rtButton(.primary)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(22)
        .frame(width: 520)
        .confirmationDialog(
            tr("删除模板「\(workflow.name)」？", "Delete template “\(workflow.name)”?"), isPresented: $asksToDelete
        ) {
            Button(tr("删除", "Delete"), role: .destructive) { submit(delete) }
        } message: {
            Text(tr("已生成的报告会保留。", "Existing reports will remain available."))
        }
    }

    private func field(_ label: String, _ prompt: String, _ text: Binding<String>) -> some View {
        FormField(label: label) {
            TextField(prompt, text: text, axis: .vertical).lineLimit(1...4).padding(.vertical, 5).fieldStyle()
        }
    }

    private func submit(_ action: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await action()
                dismiss()
            } catch { failure = error.localizedDescription }
        }
    }

    private func save() async throws {
        if let field = workflow.missingField { throw UserError(tr("请填写\(field)", "Complete this field: \(field)")) }
        var copy = workflow
        copy.name = copy.name.trimmed
        let isTaken = store.workflows.contains { $0.name == copy.name && (copy.builtin || $0.id != copy.id) }
        if isTaken { throw UserError(tr("模板名称已存在，请换一个名称", "Template name already in use. Choose another.")) }
        if copy.builtin { copy.id = "" }
        copy.builtin = false
        let room = store.room
        let items = try await store.rpc.saveWorkflow(copy, room: room)
        guard room == store.room else { return }
        store.workflows = items
        if let saved = items.first(where: { $0.name == copy.name }) { store.draft.setup = StudySetup(workflow: saved) }
    }

    private func delete() async throws {
        let room = store.room
        let items = try await store.rpc.deleteWorkflow(id: workflow.id, room: room)
        guard room == store.room else { return }
        store.workflows = items
        store.draft.setup = StudySetup()
    }
}
