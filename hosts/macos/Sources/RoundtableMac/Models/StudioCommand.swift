import Foundation

/// State-changing commands. They mirror `crates/rt-protocol/src/rpc.rs`: payload fields stay in snake case.
enum StudioCommand: Encodable, Hashable, Sendable {
    case discussion(DiscussionCommand)
    case research(ResearchCommand)
    case plan(PlanCommand)
    case member(MemberCommand)
    case workspace(WorkspaceCommand)

    /// How a command shares its room with others.
    enum Kind {
        /// One at a time per room.
        case short
        /// Takes minutes and must not hold up short commands.
        case draft
        /// Always gets through.
        case stop
    }

    var kind: Kind {
        switch self {
        case .research(.cancel), .plan(.stop): .stop
        case .plan(.generateDraft), .plan(.reviseDraft): .draft
        default: .short
        }
    }

    private enum CodingKeys: String, CodingKey { case domain, payload }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        let (domain, payload): (String, [String: JSONValue]) =
            switch self {
            case .discussion(let command): ("discussion", command.payload)
            case .research(let command): ("research", try command.payload())
            case .plan(let command): ("plan", command.payload)
            case .member(let command): ("member", try command.payload())
            case .workspace(let command): ("workspace", command.payload)
            }
        try container.encode(domain, forKey: .domain)
        try container.encode(payload, forKey: .payload)
    }
}

enum TaskOperation: String, Hashable, Sendable {
    case claim, release, reclaim, submit, approve, reject, close
}

enum DiscussionCommand: Hashable, Sendable {
    case read(room: String, after: Int)
    case say(room: String, body: String)
    case createTask(room: String, title: String)
    case transitionTask(room: String, id: Int, operation: TaskOperation, note: String)

    var payload: [String: JSONValue] {
        switch self {
        case .read(let room, let after):
            ["action": "read", "room": .string(room), "after": .integer(after)]
        case .say(let room, let body):
            ["action": "say", "room": .string(room), "body": .string(body)]
        case .createTask(let room, let title):
            ["action": "create_task", "room": .string(room), "title": .string(title)]
        case .transitionTask(let room, let id, let operation, let note):
            [
                "action": "transition_task", "room": .string(room), "task_id": .integer(id),
                "op": .string(operation.rawValue), "body": .string(note),
            ]
        }
    }
}

struct StartResearch: Hashable, Sendable {
    var room: String
    var question: String
    /// Empty lets the engine choose.
    var participants: [String] = []
    var materials: [StudyMaterial] = []
    var workflow: WorkflowTemplate?
    var continuation: ContinuationSource?
    /// 32, 64 or 96. Nil for an automatic budget.
    var budget: Int?
    var recover = true
}

enum ResearchCommand: Hashable, Sendable {
    case start(StartResearch)
    case retrySeat(room: String, round: String, member: String)
    case skipSeat(room: String, round: String, member: String)
    case cancel(room: String, round: String)

    func payload() throws -> [String: JSONValue] {
        switch self {
        case .start(let start):
            var fields: [String: JSONValue] = [
                "action": "start", "room": .string(start.room), "question": .string(start.question),
                "participants": .array(start.participants.map(JSONValue.string)),
                "materials": try .encoding(start.materials), "recover": .bool(start.recover),
            ]
            if let workflow = start.workflow { fields["workflow"] = try .encoding(workflow) }
            if let source = start.continuation { fields["continuation"] = try .encoding(source) }
            if let budget = start.budget { fields["budget_kib"] = .integer(budget) }
            return fields
        case .retrySeat(let room, let round, let member):
            return seat("retry_seat", room, round, member)
        case .skipSeat(let room, let round, let member):
            return seat("skip_seat", room, round, member)
        case .cancel(let room, let round):
            return ["action": "cancel", "room": .string(room), "round": .string(round)]
        }
    }

    private func seat(_ action: String, _ room: String, _ round: String, _ member: String) -> [String: JSONValue] {
        ["action": .string(action), "room": .string(room), "round": .string(round), "member": .string(member)]
    }
}

enum TaskDecision: String, Hashable, Sendable { case retry, drop }

/// `auto` authorizes the engine to go on by itself with this plan. It counts only while the room's switch
/// is on, and only for commands from the interface: the MCP tools refuse it.
enum PlanCommand: Hashable, Sendable {
    /// Open objections in the run behind the goal, `sourceRunID`, rule out an automatic approval.
    case generateDraft(
        room: String, repo: String, goal: String, testRunner: String, sourceRunID: String? = nil, auto: Bool = false)
    case reviseDraft(room: String, repo: String, change: String, auto: Bool = false)
    /// Also resumes a plan that stopped without a blocked task.
    case approve(room: String, repo: String, version: Int, specHash: String, auto: Bool = false)
    /// `*` retries every blocked task. Dropping needs the ID of one.
    case decide(room: String, taskID: String, choice: TaskDecision, note: String = "", auto: Bool = false)
    case stop(room: String)
    case merge(room: String, version: Int)

    var payload: [String: JSONValue] {
        switch self {
        case .generateDraft(let room, let repo, let goal, let testRunner, let sourceRunID, let auto):
            [
                "action": "generate_draft", "room": .string(room), "repo": .string(repo),
                "goal": .string(goal), "test_runner": .string(testRunner), "auto": .bool(auto),
            ].merging(sourceRunID.map { ["source_run_id": .string($0)] } ?? [:]) { _, new in new }
        case .reviseDraft(let room, let repo, let change, let auto):
            [
                "action": "revise_draft", "room": .string(room), "repo": .string(repo),
                "change": .string(change), "auto": .bool(auto),
            ]
        case .approve(let room, let repo, let version, let specHash, let auto):
            [
                "action": "approve", "room": .string(room), "repo": .string(repo),
                "version": .integer(version), "spec_hash": .string(specHash), "auto": .bool(auto),
            ]
        case .decide(let room, let taskID, let choice, let note, let auto):
            [
                "action": "decide_blocked_task", "room": .string(room), "task_id": .string(taskID),
                "choice": .string(choice.rawValue), "note": .string(note), "auto": .bool(auto),
            ]
        case .stop(let room):
            ["action": "stop", "room": .string(room)]
        case .merge(let room, let version):
            ["action": "fast_forward_merge", "room": .string(room), "version": .integer(version)]
        }
    }
}

struct NewMember: Hashable, Sendable {
    var room: String
    var who: String
    var provider: String
    var role: String
    var model: String
    var effort: EffortMode
    var port: Int?
}

enum MemberCommand: Hashable, Sendable {
    case autoFormTeam(room: String)
    case add(NewMember)
    case setPaused(room: String, who: String, paused: Bool)
    case remove(room: String, who: String)
    case changeEffort(room: String, who: String, effort: EffortMode)
    case clearNotes(room: String, who: String)
    case importPreset(room: String, json: String, activateOnlyImported: Bool)

    func payload() throws -> [String: JSONValue] {
        switch self {
        case .autoFormTeam(let room):
            ["action": "auto_form_team", "room": .string(room)]
        case .add(let member):
            [
                "action": "add", "room": .string(member.room), "who": .string(member.who),
                "provider": .string(member.provider), "role": .string(member.role),
                "model": .string(member.model), "effort": try .encoding(member.effort),
                "port": member.port.map(JSONValue.integer) ?? .null,
            ]
        case .setPaused(let room, let who, let paused):
            ["action": "set_paused", "room": .string(room), "who": .string(who), "paused": .bool(paused)]
        case .remove(let room, let who):
            ["action": "remove", "room": .string(room), "who": .string(who)]
        case .changeEffort(let room, let who, let effort):
            [
                "action": "change_effort", "room": .string(room), "who": .string(who),
                "effort": try .encoding(effort),
            ]
        case .clearNotes(let room, let who):
            ["action": "clear_notes", "room": .string(room), "who": .string(who)]
        case .importPreset(let room, let json, let activateOnlyImported):
            [
                "action": "import_preset", "room": .string(room), "preset_json": .string(json),
                "activate_only_imported": .bool(activateOnlyImported),
            ]
        }
    }
}

enum DirectoryMode: String, Hashable, Sendable {
    case existing
    case createEmptyFolder = "create_empty_folder"
    case initGitRepo = "init_git_repo"
}

enum WorkspaceCommand: Hashable, Sendable {
    case openDirectory(path: String, mode: DirectoryMode)
    case switchRoom(String)
    case setPermission(room: String, permission: WorkspacePermission)
    /// `enabled` belongs to the room, `allowAutoApprove` to all rooms. Neither starts a plan.
    case setAutoMode(room: String, enabled: Bool? = nil, allowAutoApprove: Bool? = nil)

    var payload: [String: JSONValue] {
        switch self {
        case .openDirectory(let path, let mode):
            ["action": "open_directory", "path": .string(path), "create_mode": .string(mode.rawValue)]
        case .switchRoom(let room):
            ["action": "switch_room", "room": .string(room)]
        case .setPermission(let room, let permission):
            [
                "action": "set_permission", "room": .string(room),
                "permission": .string(permission.rawValue),
            ]
        case .setAutoMode(let room, let enabled, let allowAutoApprove):
            [
                "action": "set_auto_mode", "room": .string(room), "enabled": enabled.map(JSONValue.bool),
                "allow_auto_approve": allowAutoApprove.map(JSONValue.bool),
            ].compactMapValues { $0 }
        }
    }
}
