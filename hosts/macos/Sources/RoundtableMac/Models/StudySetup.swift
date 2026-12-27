import Foundation

/// A problem the user can fix, with a message to show as it is.
struct UserError: LocalizedError, Equatable {
    var message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

/// Settings of the next research round.
struct StudySetup: Hashable, Sendable {
    var workflow: WorkflowTemplate?
    /// Input budget per call in KiB. 0 lets the engine decide.
    var budget = 0
    var recover = true
    /// Nil leaves the choice of seats to Roundtable.
    var manualSeats: [String]?

    init() {}

    init(workflow template: WorkflowTemplate) {
        workflow = template
        budget = template.budget
        recover = template.recover
        manualSeats = template.participants.isEmpty ? nil : template.participants
    }

    /// The template with the seats, budget and recovery chosen next to it.
    var completedWorkflow: WorkflowTemplate? {
        guard var workflow else { return nil }
        workflow.budget = budget
        workflow.recover = recover
        workflow.participants = manualSeats ?? []
        return workflow
    }

    func unavailableSeats(in snapshot: RoomSnapshot) -> [String] {
        let enabled = Set(snapshot.enabledMembers.map(\.who))
        return (manualSeats ?? []).filter { !enabled.contains($0) }
    }
}

extension WorkflowTemplate {
    /// The first required field that is still empty.
    var missingField: String? {
        let fields = [("模板名称", name), ("研究目标", brief), ("材料说明", requirement), ("交付格式", output)]
        return fields.first { $0.1.trimmed.isEmpty }?.0
    }
}

extension WorkflowMode {
    var label: String {
        switch self {
        case .auto: "按分歧复核"
        case .full: "强制复核"
        case .quick: "快速汇总"
        }
    }

    var explanation: String {
        switch self {
        case .auto: "作答 → 审查 → 按分歧复核 → 汇总"
        case .full: "作答 → 审查 → 强制复核 → 汇总"
        case .quick: "作答 → 汇总，跳过审查"
        }
    }
}

/// Everything typed or attached in one room that has not been sent yet.
struct RoomDraft: Hashable, Sendable {
    var question = ""
    var materials: [StudyMaterial] = []
    var continuation: ContinuationSource?
    var setup = StudySetup()
    var goal = ""
    /// Empty asks the engine to detect the runner.
    var testRunner = ""
    var change = ""
    var message = ""
    var taskTitle = ""

    /// Builds the command, or throws the reason a round cannot start.
    func startCommand(in snapshot: RoomSnapshot) throws -> StartResearch {
        let missing = setup.unavailableSeats(in: snapshot)
        if !missing.isEmpty { throw UserError("缺少席位 \(missing.joined(separator: "、"))，请重新选择") }
        if let seats = setup.manualSeats, seats.count < 2 { throw UserError("独立研究至少需要两位成员") }
        let workflow = setup.completedWorkflow
        if let workflow {
            if let field = workflow.missingField { throw UserError("请补全工作流的\(field)") }
            if materials.count < workflow.minFiles {
                throw UserError("此工作流至少需要 \(workflow.minFiles) 份材料")
            }
        }
        // The engine adds the workflow's brief or the follow-up instruction, so the text may be empty.
        if question.trimmed.isEmpty {
            if continuation?.kind == .ask { throw UserError("请填写追问内容") }
            if continuation == nil && workflow == nil { throw UserError("先说说你的想法") }
        }
        return StartResearch(
            room: snapshot.room, question: question.trimmed, participants: setup.manualSeats ?? [],
            materials: materials, workflow: workflow, continuation: continuation,
            budget: setup.budget == 0 ? nil : setup.budget, recover: setup.recover)
    }
}
