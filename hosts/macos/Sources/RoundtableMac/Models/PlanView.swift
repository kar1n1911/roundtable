import Foundation

/// Typed view of `metadata["plan"]`, the room's current plan.
struct PlanView: Hashable, Sendable {
    struct Check: Hashable, Sendable {
        var name: String
        /// True when the check must pass both before and after the change.
        var mustKeepPassing: Bool
        var script: String
    }

    struct Task: Hashable, Identifiable, Sendable {
        var id: String
        var title: String
        var acceptance = ""
        var owner = ""
        /// Files the task may only read.
        var inputs: [String] = []
        /// Files the task may write.
        var files: [String] = []
        var deps: [String] = []
        var checks: [Check] = []
    }

    struct Progress: Hashable, Sendable {
        var state: String
        var worker: String
        var reviewer: String
        var error: String
        var feedback: String
        /// The user has to choose between retrying and dropping the task.
        var awaitsDecision: Bool
        var question: String

        var isFinished: Bool { ["integrated", "approved", "dropped"].contains(state) }
    }

    struct Branch: Hashable, Sendable {
        var name: String
        var commit: String
        var state: String
        var target: String
    }

    var version: Int
    var status: String
    var specHash: String
    var originalIdea: String
    var goal: String
    var constraints: String
    var question: String
    var error: String
    var notice: String
    var summary: String
    var forecast: String
    var tasks: [Task]
    var progress: [String: Progress]
    var branch: Branch?

    var canMerge: Bool { status == "done" && branch?.state == "open" }
    /// A draft is revised instead of replaced.
    var isReplaceable: Bool { ["done", "cancelled", "stopped", "failed", "blocked"].contains(status) }

    /// What the plan needs from the user now.
    var attention: RoomStatus? {
        switch status {
        case "draft": .awaitsApproval
        case "blocked": .blocked
        default: canMerge ? .awaitsMerge : nil
        }
    }

    init?(_ snapshot: RoomSnapshot) {
        guard let plan = snapshot.metadata["plan"], case .object = plan else { return nil }
        let outerSpec = plan["spec"]
        // The 1.x plugin nests the specification one level deeper.
        let spec = outerSpec?["plan"] ?? outerSpec
        version = plan["version"]?.int ?? 0
        status = plan["status"]?.text ?? ""
        specHash = plan.first("specHash", "spec_hash", "hash")?.text ?? ""
        originalIdea = plan["goal"]?.text ?? ""
        goal = spec?["goal"]?.text ?? ""
        constraints = spec?["constraints"]?.text ?? ""
        question = plan["question"]?.text ?? outerSpec?["question"]?.text ?? ""
        error = plan["error"]?.text ?? ""
        notice = plan["notice"]?.text ?? ""
        summary = plan["summary"]?.text ?? ""
        forecast = plan["forecast"]?["text"]?.text ?? plan["forecast"]?.text ?? ""
        tasks = (spec?["tasks"]?.items ?? []).map(Task.init)
        let rows = (plan["tasks"]?.items ?? []).map { ($0["id"]?.text ?? "", Progress($0)) }
        progress = Dictionary(rows, uniquingKeysWith: { _, last in last })
        branch = plan["branch"].flatMap(Branch.init)
    }
}

extension PlanView.Task {
    init(_ value: JSONValue) {
        id = value["id"]?.text ?? ""
        title = value["title"]?.text ?? ""
        acceptance = value["acceptance"]?.text ?? ""
        owner = value["owner"]?.text ?? ""
        inputs = value["inputs"]?.texts ?? []
        files = value["files"]?.texts ?? []
        deps = value["deps"]?.texts ?? []
        checks = (value["checks"]?.items ?? []).map { check in
            PlanView.Check(
                name: check["name"]?.text ?? "", mustKeepPassing: check["expect"]?.text == "keep",
                script: check["script"]?.text ?? "")
        }
    }
}

extension PlanView.Progress {
    init(_ value: JSONValue) {
        state = value["state"]?.text ?? ""
        worker = value["worker"]?.text ?? ""
        reviewer = value["reviewer"]?.text ?? ""
        error = value["error"]?.text ?? ""
        feedback = value["feedback"]?.text ?? ""
        awaitsDecision = value.first("decide", "awaitingDecision")?.isTrue ?? false
        question = value["question"]?.text ?? ""
    }
}

extension PlanView.Branch {
    init?(_ value: JSONValue) {
        guard let name = value["name"]?.text, !name.isEmpty else { return nil }
        self.name = name
        commit = value["commit"]?.text ?? ""
        state = value["state"]?.text ?? ""
        target = value["target"]?.text ?? ""
    }
}

/// What is going on in a room, for the sidebar and the menu bar.
enum RoomStatus: String, Sendable {
    case studying = "盲审中"
    case drafting = "起草中"
    case running = "执行中"
    case awaitsApproval = "待批"
    case blocked = "需处理"
    case awaitsMerge = "待合入"

    var label: String {
        switch self {
        case .studying: tr(rawValue, "Blind review")
        case .drafting: tr(rawValue, "Drafting")
        case .running: tr(rawValue, "Running")
        case .awaitsApproval: tr(rawValue, "Approval")
        case .blocked: tr(rawValue, "Action needed")
        case .awaitsMerge: tr(rawValue, "Ready to merge")
        }
    }

    var isWorking: Bool { [.studying, .drafting, .running].contains(self) }

    init?(_ snapshot: RoomSnapshot) {
        let plan = PlanView(snapshot)
        if StudyView(snapshot)?.isActive == true {
            self = .studying
        } else if plan?.status == "planning" {
            self = .drafting
        } else if plan?.status == "running" {
            self = .running
        } else if let attention = plan?.attention {
            self = attention
        } else {
            return nil
        }
    }
}
