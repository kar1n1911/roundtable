import Foundation

/// Who did how much of a plan. The engine counts, and these types only read and word it.
/// `ui/src/state/plan-workload.ts` follows the same rules with the same test data.
struct PlanWorkload: Hashable, Sendable {
    /// One member's part: planned for a draft, recorded once the plan runs.
    struct Share: Hashable, Sendable {
        var who: String
        var drafted: Int
        var implemented: Int
        var reviewed: Int
        /// Percentage of the estimated work. Unrelated to the quota of the account.
        var share: Double

        /// Empty without any finished part.
        var text: String {
            let parts = [
                drafted > 0 ? tr("起草 \(drafted)", "drafts \(drafted)") : nil,
                implemented > 0 ? tr("实现 \(implemented)", "implements \(implemented)") : nil,
                reviewed > 0 ? tr("复核 \(reviewed)", "reviews \(reviewed)") : nil,
            ].compactMap(\.self)
            return parts.isEmpty ? "" : "\(who) \(parts.joined(separator: tr("、", ", ")))"
        }
    }

    /// The member with the largest share comes first.
    var shares: [Share]

    init(_ value: JSONValue?) {
        let rows = (value?.items ?? []).compactMap { row -> Share? in
            guard let who = row["who"]?.text, !who.isEmpty else { return nil }
            return Share(
                who: who, drafted: row["drafted"]?.int ?? 0, implemented: row["implemented"]?.int ?? 0,
                reviewed: row["reviewed"]?.int ?? 0, share: row["share"]?.double ?? 0)
        }
        // `sorted` does not promise to keep the order of equal shares.
        shares = rows.enumerated()
            .sorted { ($1.element.share, $0.offset) < ($0.element.share, $1.offset) }
            .map(\.element)
    }

    /// Nil unless at least two members take part, because one alone has nothing to compare.
    var text: String? {
        let members = shares.map(\.text).filter { !$0.isEmpty }
        return members.count < 2 ? nil : members.joined(separator: " · ")
    }

    var hint: String {
        let percentages = shares.map { "\($0.who) \(Int($0.share.rounded()))%" }.joined(separator: " · ")
        return tr(
            "按任务大小和调用次数估算的工作量占比，不是账号额度",
            "Share of the work, estimated from task sizes and model calls. This is not account quota.") + "\n" + percentages
    }

    static func label(status: String) -> String {
        status == "draft" ? tr("预计分工", "Planned split") : tr("分工", "Work split")
    }
}

/// The model calls for one draft of a task. Plans from before the field have no entries.
struct PlanAttemptWork: Hashable, Sendable {
    struct Entry: Hashable, Sendable {
        var who: String
        var kind: String
        /// Empty until a review ends with a valid verdict.
        var verdict: String
    }

    var entries: [Entry]

    init(_ value: JSONValue?) {
        entries = (value?.items ?? []).compactMap { row in
            guard let who = row["who"]?.text, !who.isEmpty else { return nil }
            return Entry(who: who, kind: row["kind"]?.text ?? "", verdict: row["verdict"]?.text ?? "")
        }
    }

    /// Who really worked on the draft. An assigned reviewer only counts after giving a verdict. Every
    /// call has its own entry, so a member that was asked again is named once.
    var text: String {
        let reviewers = Set(entries.filter { $0.kind == "review" && !$0.verdict.isEmpty }.map(\.who))
        var parts = entries.compactMap { entry -> String? in
            switch entry.kind {
            case "implement": tr("\(entry.who) 实现", "\(entry.who) implemented")
            case "review":
                reviewers.contains(entry.who)
                    ? tr("\(entry.who) 复核", "\(entry.who) reviewed")
                    : tr("\(entry.who) 复核未完成", "\(entry.who) did not finish the review")
            default: nil
            }
        }
        if !parts.isEmpty, !entries.contains(where: { $0.kind == "review" }) {
            parts.append(tr("未到复核", "not reviewed yet"))
        }
        var named = Set<String>()
        return parts.filter { named.insert($0).inserted }.joined(separator: " · ")
    }
}
