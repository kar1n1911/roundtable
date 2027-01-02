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

    /// One draft of a task, as `repairs.rs` records it.
    struct Attempt: Hashable, Sendable {
        var number: Int
        /// `integrated`, `failed` or `interrupted`.
        var state: String
        /// What kind of failure it was, such as `test` or `review`.
        var kind: String
        var error: String
        var calls: Int
        var seconds: Double
        var work: PlanAttemptWork
    }

    struct Progress: Hashable, Sendable {
        var state: String
        var worker: String
        var reviewer: String
        var error: String
        var feedback: String
        /// Number of the latest draft, counted from 1. Starts again when the user decides to go on.
        var attempt: Int
        var attempts: [Attempt]
        /// Suggestions of the reviewer that did not keep the task from passing.
        var notes: [String]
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
    var workload: PlanWorkload
    var tasks: [Task]
    var progress: [String: Progress]
    var branch: Branch?
    /// The converged run the draft was made from.
    var sourceRunID: String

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
        workload = PlanWorkload(plan["workload"])
        tasks = (spec?["tasks"]?.items ?? []).map(Task.init)
        let rows = (plan["tasks"]?.items ?? []).map { ($0["id"]?.text ?? "", Progress($0)) }
        progress = Dictionary(rows, uniquingKeysWith: { _, last in last })
        branch = plan["branch"].flatMap(Branch.init)
        sourceRunID = plan["automation"]?["sourceRunId"]?.text ?? ""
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
        attempt = value["attempt"]?.int ?? 0
        attempts = (value["attempts"]?.items ?? []).map(PlanView.Attempt.init)
        notes = value["notes"]?.texts ?? []
        awaitsDecision = value.first("decide", "awaitingDecision")?.isTrue ?? false
        question = value["question"]?.text ?? ""
    }
}

extension PlanView.Attempt {
    init(_ value: JSONValue) {
        number = value["attempt"]?.int ?? 0
        state = value["state"]?.text ?? ""
        kind = value["kind"]?.text ?? ""
        error = value["error"]?.text ?? ""
        calls = value["calls"]?.int ?? 0
        seconds = (value["elapsedMs"]?.double ?? 0) / 1000
        work = PlanAttemptWork(value["work"])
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
    case waiting = "等待额度"

    var label: String {
        switch self {
        case .studying: tr(rawValue, "Blind review")
        case .drafting: tr(rawValue, "Drafting")
        case .running: tr(rawValue, "Running")
        case .awaitsApproval: tr(rawValue, "Approval")
        case .blocked: tr(rawValue, "Action needed")
        case .awaitsMerge: tr(rawValue, "Ready to merge")
        case .waiting: tr(rawValue, "Waiting for quota")
        }
    }

    var isWorking: Bool { [.studying, .drafting, .running].contains(self) }

    init?(_ snapshot: RoomSnapshot) {
        let plan = PlanView(snapshot)
        if snapshot.isStudying {
            self = .studying
        } else if plan?.status == "planning" || AutomationView(snapshot).state == "planning" {
            // A draft the engine is about to approve by itself does not wait for the user.
            self = .drafting
        } else if plan?.status == "running" {
            self = .running
        } else {
            let isPaused = plan?.status != "blocked" && snapshot.wait(for: plan)?.isWaiting == true
            let waits = snapshot.quotaWaits
            if let attention = plan?.attention, !isPaused {
                self = attention
            } else if !waits.isEmpty {
                self = waits.allSatisfy(\.isWaiting) ? .waiting : .blocked
            } else {
                return nil
            }
        }
    }
}
