import Foundation

/// Work that waits for quota, one entry of `metadata["quotaWaits"]`.
struct QuotaWait: Hashable, Identifiable, Sendable {
    enum Kind: String, Sendable { case draft, plan, study, converge }
    enum State: String, Sendable { case waiting, resuming, needsUser = "needs_user" }

    var id: String
    var room: String
    var kind: Kind
    /// Plan version, study round or run ID.
    var target: String
    var stage: String
    var taskID: String
    var who: String
    var quotaKey: String
    var window: String
    var resetAtMs: Int?
    var source: String
    /// Needs a payment, so time alone never restores it.
    var billing: Bool
    /// Nil when the work does not go on by itself.
    var resumeAtMs: Int?
    var state: State
    var reason: String
    /// Names of the results that were kept.
    var kept: [String]
    /// Waits in a row without progress.
    var waits: Int
    var firstWaitMs: Int

    /// True while nobody has to do anything.
    var isWaiting: Bool { state != .needsUser }

    init?(_ value: JSONValue) {
        guard let id = value["id"]?.text, !id.isEmpty, let kind = value["kind"]?.text.flatMap(Kind.init) else { return nil }
        self.id = id
        self.kind = kind
        // A state from a newer engine is left to the user.
        state = value["state"]?.text.flatMap(State.init) ?? .needsUser
        room = value["room"]?.text ?? ""
        target = value["target"]?.text ?? ""
        stage = value["stage"]?.text ?? ""
        taskID = value["taskId"]?.text ?? ""
        who = value["who"]?.text ?? ""
        quotaKey = value["quotaKey"]?.text ?? ""
        window = value["window"]?.text ?? "unknown"
        resetAtMs = value["resetAtMs"]?.int
        source = value["source"]?.text ?? "unknown"
        billing = value["billing"]?.isTrue ?? false
        resumeAtMs = value["resumeAtMs"]?.int
        reason = value["reason"]?.text ?? ""
        kept = value["kept"]?.texts ?? []
        waits = value["waits"]?.int ?? 0
        firstWaitMs = value["firstWaitMs"]?.int ?? 0
    }
}

/// An account that rests until its quota returns.
struct AccountCooldown: Codable, Hashable, Identifiable, Sendable {
    /// Provider and quota pool, such as `claude/*`, `agy/gemini` or `local/1234`.
    let key: String
    let provider: String
    let window: String
    let resetAtMs: Int?
    let source: String
    let billing: Bool
    /// Time of the next attempt. Without a known reset this is a backoff, not a promise.
    let sleepUntilMs: Int
    let strikes: Int

    var id: String { key }
}

struct QuotaStatus: Codable, Hashable, Sendable {
    /// Only accounts that are resting now.
    let accounts: [AccountCooldown]
    let autoResumeQuota: Bool
}

/// Set on a run that waits. The room has the details under the same ID.
struct RunWaiting: Codable, Hashable, Sendable {
    let waitId: String
    let who: String
    let stage: String
    let since: String
    let resetAtMs: Int?
}

extension RoomSnapshot {
    /// Empty for engines that do not wait for quota.
    var quotaWaits: [QuotaWait] { (metadata["quotaWaits"]?.items ?? []).compactMap(QuotaWait.init) }

    /// Nil when the engine does not have the setting.
    var autoResumeQuota: Bool? {
        guard case .bool(let isOn) = metadata["autoResumeQuota"] else { return nil }
        return isOn
    }

    /// The wait that explains why the plan, or the next draft of it, does not move.
    func wait(for plan: PlanView?) -> QuotaWait? {
        if let plan, ["planning", "running"].contains(plan.status) { return nil }
        let waits = quotaWaits
        if let draft = waits.first(where: { $0.kind == .draft }) { return draft }
        guard let plan, ["stopped", "blocked"].contains(plan.status) else { return nil }
        return waits.first { $0.kind == .plan && $0.target == String(plan.version) }
    }

    func wait(for study: StudyView) -> QuotaWait? {
        quotaWaits.first { $0.kind == .study && $0.target == study.round }
    }

    /// Nil for a moment after a change, because run and room are read separately.
    func wait(for run: RunSnapshot) -> QuotaWait? {
        guard let waiting = run.waiting else { return nil }
        let waits = quotaWaits.filter { $0.kind == .converge }
        return waits.first { $0.id == waiting.waitId } ?? waits.first { $0.target == run.runId }
    }

    /// False while the study waits for quota, because the room is free until it goes on.
    var isStudying: Bool {
        guard let study = StudyView(self), study.isActive else { return false }
        return wait(for: study) == nil
    }
}
