import Foundation

/// Typed view of `metadata["automation"]`: the switch, how far the engine got by itself, and why.
struct AutomationView: Hashable, Sendable {
    enum Verdict: String, Sendable { case ok = "OK", okWithNotes = "OK_WITH_NOTES", dispute = "DISPUTE" }

    /// What a second model said about the draft before anyone approved it.
    struct Review: Hashable, Sendable {
        var reviewer: String
        var model: String
        var verdict: Verdict
        var notes: String
        /// The plan touches CI, release or deployment files, which only the user may approve.
        var isSensitive: Bool
        var specHash: String
    }

    struct Approval: Hashable, Sendable {
        var isAutomatic: Bool
        var reviewer: String
    }

    /// The switch of the open room.
    var isEnabled: Bool
    /// One setting for all rooms.
    var allowsAutoApprove: Bool
    var needsUser: Bool
    var state: String
    var phase: String
    var taskID: String
    /// Number of the draft in progress: the first implementation is 1.
    var attempt: Int
    var attemptLimit: Int
    var repairsUsed: Int
    var repairLimit: Int
    var callsUsed: Int
    var elapsedSeconds: Double
    var review: Review?
    var approval: Approval?
    var log: [String]

    /// True while the engine drafts, reviews, approves or runs the plan.
    var isAdvancing: Bool { ["planning", "running"].contains(state) }

    init(_ snapshot: RoomSnapshot?) {
        let record = snapshot?.metadata["automation"]
        isEnabled = record?["enabled"]?.isTrue ?? false
        allowsAutoApprove = record?["allowAutoApprove"]?.isTrue ?? false
        needsUser = record?["needsUser"]?.isTrue ?? false
        state = record?["state"]?.text ?? ""
        phase = record?["phase"]?.text ?? ""
        taskID = record?["taskId"]?.text ?? ""
        attempt = record?["attempt"]?.int ?? 0
        attemptLimit = record?["attemptLimit"]?.int ?? 2
        repairsUsed = record?["repairsUsed"]?.int ?? 0
        repairLimit = record?["repairLimit"]?.int ?? 8
        callsUsed = record?["callsUsed"]?.int ?? 0
        elapsedSeconds = (record?["elapsedMs"]?.double ?? 0) / 1000
        review = record?["draftReview"].flatMap(Review.init)
        approval = record?["approval"].flatMap(Approval.init)
        log = record?["log"]?.texts ?? []
    }
}

extension AutomationView.Review {
    init?(_ value: JSONValue) {
        guard let verdict = value["verdict"]?.text.flatMap(AutomationView.Verdict.init) else { return nil }
        self.verdict = verdict
        reviewer = value["reviewer"]?.text ?? ""
        model = value["model"]?.text ?? ""
        notes = value["notes"]?.text ?? ""
        isSensitive = value["sensitive"]?.isTrue ?? false
        specHash = value["specHash"]?.text ?? ""
    }
}

extension AutomationView.Approval {
    init?(_ value: JSONValue) {
        guard let by = value["by"]?.text, !by.isEmpty else { return nil }
        isAutomatic = by == "auto"
        reviewer = value["reviewer"]?.text ?? ""
    }
}

// MARK: Texts

extension AutomationView {
    private var phaseText: String {
        switch phase {
        case "planning": tr("正在起草", "Drafting")
        case "draft_review": tr("正在独立审稿", "Independent review of the draft")
        case "preflight": tr("正在核对批准条件", "Checking approval conditions")
        case "baseline": tr("正在检查改动前的测试", "Testing the code before the change")
        case "implementing": tr("正在实现", "Implementing")
        case "repairing": tr("自动修复 \(max(0, attempt - 1))/\(max(0, attemptLimit - 1))", "Auto repair \(max(0, attempt - 1))/\(max(0, attemptLimit - 1))")
        case "reviewing": tr("正在复核", "Reviewing")
        default: ""
        }
    }

    /// Empty when there is nothing to say yet.
    var statusLine: String {
        var parts: [String] = []
        if isAdvancing {
            parts.append(phaseText)
            if state == "running", phase != "baseline" { parts.append(taskID) }
        }
        if repairsUsed > 0 { parts.append(tr("返工 \(repairsUsed)/\(repairLimit)", "Repairs \(repairsUsed)/\(repairLimit)")) }
        if callsUsed > 0 { parts.append(tr("调用 \(callsUsed) 次", "Model calls: \(callsUsed)")) }
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// Who let the plan run.
    var approvalText: String {
        guard let approval else { return "" }
        guard approval.isAutomatic else { return tr("由你批准", "Approved by you") }
        return tr(
            "自动批准 · \(approval.reviewer) 独立审稿通过，草案和基线未变，不含 CI 或部署配置",
            "Approved automatically · \(approval.reviewer) passed the draft, draft and base are unchanged, no CI or deployment files"
        )
    }

    /// The engine logs attempts as `id 第 2 稿 Test` and reviews as `name [OK] notes`.
    static func logText(_ line: String) -> String {
        if let match = line.wholeMatch(of: /(\S+) 第 (\d+) 稿 (\w+)/) {
            let (_, id, number, kind) = match.output
            let failure = Labels.failure(kind.lowercased())
            return tr("\(id) 第 \(number) 稿：\(failure)", "\(id), attempt \(number): \(failure)")
        }
        if let match = line.wholeMatch(of: /(.+?) \[(OK|OK_WITH_NOTES|DISPUTE)\]\s*((?s).*)/),
            let verdict = Verdict(rawValue: String(match.output.2))
        {
            let head = tr("\(match.output.1)：\(verdict.label)", "\(match.output.1): \(verdict.label)")
            return match.output.3.isEmpty ? head : "\(head) · \(match.output.3)"
        }
        return Labels.diagnostic(line)
    }
}

extension AutomationView.Verdict {
    var label: String {
        switch self {
        case .ok: tr("审稿通过", "Passed")
        case .okWithNotes: tr("通过并附建议", "Passed with suggestions")
        case .dispute: tr("建议修改", "Changes suggested")
        }
    }

    var tone: KeyPath<ThemePalette, Tone> {
        switch self {
        case .ok: \.good
        case .okWithNotes: \.info
        case .dispute: \.warn
        }
    }
}
