import Foundation

/// Typed view of `metadata["study"]`, the latest research round of a room.
struct StudyView: Hashable, Sendable {
    struct Seat: Hashable, Identifiable, Sendable {
        var who: String
        var state: String
        var reason: String
        var attempts: Int
        var submitted = false
        var resetAtMs: Int?
        var needsRetry: Bool { state == "failed" || state == "需重试" }
        /// The account of the seat is out of quota.
        var isResting: Bool { state == "cooldown" }
        var id: String { who }
    }

    enum StageStatus: Hashable, Sendable { case waiting, running, published, skipped }

    var round: String
    var question: String
    var phase: String
    var mode: WorkflowMode
    var submitted: Int?
    var total: Int?
    var elapsedSeconds: Double?
    var staffing: String
    /// Stages whose documents are public.
    var published: [String]
    var seats: [Seat]
    var source: ContinuationSource?

    var isActive: Bool { phase != "done" && phase != "cancelled" }
    var stages: [String] { mode == .quick ? ["answer", "summary"] : ["answer", "review", "verify", "summary"] }

    /// With fewer than two seats left, nothing could be cross-checked.
    var canSkipSeat: Bool { phase != "summary" && seats.count > 2 }

    init?(_ snapshot: RoomSnapshot) {
        let study = snapshot.metadata["study"] ?? .object([:])
        guard let phase = study["phase"]?.text ?? snapshot.activeStudyPhase else { return nil }
        self.phase = phase
        round = study["round"]?.text ?? ""
        question = study["question"]?.text ?? ""
        let modeName = study["workflow"]?["mode"]?.text ?? study["mode"]?.text ?? ""
        mode = WorkflowMode(rawValue: modeName) ?? .auto
        submitted = study["submitted"]?.int
        total = study["total"]?.int
        elapsedSeconds = study.first("elapsed", "elapsedSeconds")?.double
        staffing = study["staffing"]?.text ?? ""
        published = study.first("revealed", "published")?.texts ?? []
        seats = (study.first("seats", "status")?.items ?? []).map { seat in
            Seat(
                who: seat["who"]?.text ?? "", state: seat["state"]?.text ?? "",
                reason: seat["reason"]?.text ?? "", attempts: seat["attempts"]?.int ?? 0,
                submitted: seat["submitted"]?.isTrue ?? false, resetAtMs: seat["resetAtMs"]?.int)
        }
        source = try? study["source"]?.decoded(as: ContinuationSource.self)
    }

    func status(of stage: String) -> StageStatus {
        if published.contains(stage) { return .published }
        if stage == phase { return .running }
        // No seat raised a dispute, so the round went straight to the summary.
        return stage == "verify" && ["summary", "done"].contains(phase) ? .skipped : .waiting
    }

    func statusLabel(of stage: String, isWaiting: Bool = false) -> String {
        switch status(of: stage) {
        case .published: tr("已公开", "Published")
        case .running:
            [
                isWaiting ? RoomStatus.waiting.label : nil,
                total.map { tr("\(submitted ?? 0) / \($0) 已交", "\(submitted ?? 0) / \($0) submitted") }
                    ?? (isWaiting ? nil : tr("进行中", "In progress")),
            ]
            .compactMap { $0 }.joined(separator: " · ")
        case .skipped: tr("无需复核", "No verification needed")
        case .waiting: tr("等待", "Waiting")
        }
    }
}
