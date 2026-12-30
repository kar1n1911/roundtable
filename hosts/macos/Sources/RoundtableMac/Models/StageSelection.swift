/// The stage open beside the result. A choice belongs to one run, the next one starts without it.
struct StageSelection: Equatable {
    private var runId: String?
    private var stage: Evidence?

    /// Picks a stage, or closes it when it is the one on screen.
    mutating func toggle(_ next: Evidence, in run: RunSnapshot) {
        let isOpen = shown(in: run) == next
        runId = run.runId
        stage = isOpen ? nil : next
    }

    mutating func close(in run: RunSnapshot) {
        runId = run.runId
        stage = nil
    }

    /// What the composer is about: only a stage the user picked.
    func target(in run: RunSnapshot) -> Evidence? {
        guard isCurrent(run) else { return nil }
        return stage
    }

    /// Without a choice, a run in progress shows its current step and a finished one its result.
    func shown(in run: RunSnapshot) -> Evidence? {
        isCurrent(run) ? stage : run.running ? run.currentStep : nil
    }

    /// The result is not a stage beside the text, it is the text.
    func drawer(in run: RunSnapshot) -> Evidence? {
        shown(in: run).flatMap { $0 == .result ? nil : $0 }
    }

    /// A later snapshot may no longer contain the stage.
    private func isCurrent(_ run: RunSnapshot) -> Bool {
        runId == run.runId && (stage.map { run.target($0) != nil } ?? true)
    }
}

extension RunSnapshot {
    /// The step in progress.
    var currentStep: Evidence {
        switch charter.status.phase {
        case "Proposing":
            if let item = proposals.first(where: { $0.status.phase == "Running" }) ?? proposals.first {
                return .proposal(item.id)
            }
        case "ExecutingWork":
            if let item = workItems.first(where: { !["Integrated", "Open"].contains($0.status.phase) }) {
                return .work(item.id)
            }
        case "ConvergingRfc": return .rfc
        case "Unifying": return .result
        default: break
        }
        return rfc.status.critiques.isEmpty && rfc.status.sharedContract.isEmpty ? .charter : .rfc
    }
}

/// How much independent work went into the one result.
struct RunDigest: Equatable {
    var proposals, critiques, resolved, integrated, items: Int
    /// Accepted by somebody other than their author.
    var verified: Int
    var reviews, crossCompany: Int
    /// Integrated although the last review still objects.
    var contested: [String]

    init(_ run: RunSnapshot) {
        proposals = run.proposals.count { $0.status.phase == "Submitted" }
        critiques = run.rfc.status.critiques.count
        resolved = run.rfc.status.disputesResolved.count
        items = run.workItems.count
        let done = run.workItems.filter { $0.status.phase == "Integrated" }
        integrated = done.count
        verified = done.count {
            guard let last = $0.status.attempts.last, let review = last.review else { return false }
            return review.verdict == "OK" && review.reviewer != last.worker
        }
        contested = done.filter { $0.status.attempts.last?.review?.verdict == "DISPUTE" }.map(\.id)
        // The last healthy peer has to review its own work, which is no independent evidence.
        let reviewed = run.workItems.flatMap(\.status.attempts).filter { attempt in
            attempt.review.map { $0.reviewer != attempt.worker } ?? false
        }
        reviews = reviewed.count
        crossCompany = reviewed.count { $0.review?.reviewerCompany != $0.workerCompany }
    }

    var isEmpty: Bool { resolved == 0 && verified == 0 && contested.isEmpty }
}
