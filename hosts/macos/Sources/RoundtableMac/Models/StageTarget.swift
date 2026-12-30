import Foundation

struct StageTarget: Equatable, Sendable {
    let runId: String
    let kind: String
    let id: String
    let title: String
    let generation: UInt64

    /// Drafts belong to the stage, also after a change has produced a new run.
    var draftKey: String { "\(kind):\(id)" }

    func params(room: String, _ key: String, _ text: String) -> [String: String] {
        ["room": room, "runId": runId, "targetKind": kind, "targetId": id, key: text]
    }

    func matches(_ answer: StageExplanation) -> Bool {
        kind == answer.targetKind && (id == answer.targetId || (kind == "proposal" && id == "prop-" + answer.targetId))
    }

    var impact: String {
        switch kind {
        case "charter": tr("重新生成全部提案、契约、工单和终稿。", "Rebuild proposals, RFC, work items and final result.")
        case "proposal": tr("仅修改此提案，再生成契约、工单和终稿。", "Keep other proposals and rebuild the RFC, work items and result.")
        case "rfc": tr("保留提案和交叉审阅，重算契约、工单和终稿。", "Keep proposals and critiques. Rebuild the RFC, work items and result.")
        case "work_item":
            tr("仅重算 \(id)、下游工单和终稿，保留提案、契约及无关工单。",
               "Recompute only \(id), its dependents and the final result.")
        default: tr("仅重新汇总终稿，保留全部工单。", "Rewrite only the final result. Keep all work items.")
        }
    }
}

extension RunSnapshot {
    func target(_ selection: Evidence) -> StageTarget? {
        func stage(_ kind: String, _ meta: ObjectMeta, _ title: String) -> StageTarget {
            StageTarget(runId: runId, kind: kind, id: meta.name, title: title, generation: meta.generation)
        }
        switch selection {
        case .charter: return stage("charter", charter.meta, tr("目标", "Charter"))
        case .proposal(let id):
            guard let p = proposals.first(where: { $0.id == id }) else { return nil }
            return stage("proposal", p.meta, tr("提案", "Proposal") + " · " + p.spec.peer)
        case .rfc: return stage("rfc", rfc.meta, "RFC")
        case .work(let id):
            guard let item = workItems.first(where: { $0.id == id }) else { return nil }
            return stage("work_item", item.meta, id + " · " + item.spec.title)
        case .result: return stage("delivery", delivery.meta, tr("统一成果", "Unified result"))
        }
    }
}
