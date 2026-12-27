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
                Picker("工作流", selection: workflowSelection) {
                    Text("自由研究").tag("")
                    ForEach(store.workflows) { Text($0.builtin ? $0.name : "我的 · \($0.name)").tag($0.id) }
                }
                Button("编辑…") { edited = setup.completedWorkflow }
                    .disabled(setup.workflow == nil)
                Button("新建…") { edited = WorkflowTemplate() }
            }
            if let workflow = setup.workflow {
                Hint(workflow.mode.explanation)
                Hint("材料 · \(workflow.requirement)\(workflow.minFiles > 0 ? "，至少 \(workflow.minFiles) 份" : "")")
            }
            Toggle("失败后自动恢复", isOn: $store.draft.setup.recover)
            Toggle("手动选择本轮成员", isOn: isManual)
            if setup.manualSeats != nil {
                FlowLayout(spacing: 12) {
                    ForEach(snapshot.enabledMembers) { Toggle($0.who, isOn: isSelected($0.who)) }
                }
            }
            let missing = setup.unavailableSeats(in: snapshot)
            if !missing.isEmpty { Warning("缺少席位 \(missing.joined(separator: "、"))，请重新选择。") }
        }
        .toggleStyle(.checkbox)
        .padding(16)
        .frame(width: 420)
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
            Heading(workflow.id.isEmpty ? "新建工作流" : "编辑工作流", size: 18)
            field("模板名称", "输入新名称可另存", $workflow.name)
            field("研究目标", "每轮都会附加的研究要求", $workflow.brief)
            field("材料说明", "说明需要哪些文件或项目资料", $workflow.requirement)
            field("交付格式", "报告结构、语言和验收要求", $workflow.output)
            HStack {
                Picker("研究阶段", selection: $workflow.mode) {
                    ForEach(WorkflowMode.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                Stepper("最少附件数 \(workflow.minFiles)", value: $workflow.minFiles, in: 0...6)
            }
            Hint("同时保存选席、预算和恢复设置，不保存附件和输入内容。")
            if let failure { Warning(failure) }
            HStack {
                if isOwn {
                    Button("删除模板…") { asksToDelete = true }.rtButton(.danger)
                }
                Spacer()
                Button("取消") { dismiss() }.rtButton().keyboardShortcut(.cancelAction)
                Button(isOwn ? "保存模板" : "另存为我的模板") { submit(save) }
                    .rtButton(.primary)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(22)
        .frame(width: 520)
        .confirmationDialog("删除模板「\(workflow.name)」？", isPresented: $asksToDelete) {
            Button("删除", role: .destructive) { submit(delete) }
        } message: {
            Text("已生成的报告会保留。")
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
        if let field = workflow.missingField { throw UserError("请填写\(field)") }
        var copy = workflow
        copy.name = copy.name.trimmed
        let isTaken = store.workflows.contains { $0.name == copy.name && (copy.builtin || $0.id != copy.id) }
        if isTaken { throw UserError("模板名称已存在，请换一个名称") }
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
