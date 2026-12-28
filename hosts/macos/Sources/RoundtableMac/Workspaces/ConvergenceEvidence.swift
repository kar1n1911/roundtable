import SwiftUI

struct ConvergenceEvidence: View {
    @Environment(\.rtTheme) private var theme
    let run: RunSnapshot
    @Binding var selection: Evidence

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Heading(tr("过程证据", "Evidence"))
            switch selection {
            case .charter:
                let charter = run.charter
                Text(charter.spec.goal)
                Text(charter.spec.cwd).font(theme.mono)
                Hint(tr("开始 ", "Started ") + charter.status.startedAt)
                if let end = charter.status.finishedAt { Hint(tr("结束 ", "Finished ") + end) }
                Hint("generation \(charter.meta.generation) · resourceVersion \(charter.meta.resourceVersion)")
                ForEach(run.nodes) { node in
                    Text([node.id, node.spec.model, node.spec.role].joined(separator: " · "))
                    if let error = node.status.lastError { Text(error).foregroundStyle(theme.danger.ink) }
                }
            case .proposal(let id):
                FlowLayout(spacing: 5) {
                    ForEach(run.proposals) { item in
                        Button(item.spec.peer) { selection = .proposal(item.id) }
                            .rtButton(item.id == id ? .primary : .ghost)
                    }
                }
                if let p = run.proposals.first(where: { $0.id == id }) {
                    Hint("\(p.spec.model) · \(controlLabel(p.status.phase)) · \(p.status.durationMs) ms")
                    Text(p.status.thesis).fontWeight(.medium)
                    ForEach(p.status.proposedTasks, id: \.self) { Text("• " + $0) }
                    NativeMarkdownView(source: p.status.rawMarkdown)
                }
            case .rfc: contract
            case .work(let id):
                if let item = run.workItems.first(where: { $0.id == id }) { work(item) }
            case .result:
                Heading(tr("统一成果", "Unified result"))
                Hint("\(run.delivery.status.unifiedBy) · \(run.delivery.status.durationMs) ms")
                NativeMarkdownView(source: run.delivery.status.executiveSummary)
                ForEach(run.workItems) { item in
                    Button(item.spec.title) { selection = .work(item.id) }.rtButton(.ghost)
                }
            }
            Divider()
            DisclosureGroup(tr("事件时间线", "Event timeline") + " (\(run.events.count))") {
                ForEach(run.events, id: \.seq) { event in
                    VStack(alignment: .leading, spacing: 4) {
                        Text("#\(event.seq) · \(event.at)").font(theme.small)
                        Text("\(event.reason) · \(event.kind)/\(event.object)").font(theme.mono)
                        Text(event.message)
                    }
                    .foregroundStyle(event.level == "Warning" ? theme.warn.ink : theme.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Divider()
                }
            }
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    @ViewBuilder private var contract: some View {
        let rfc = run.rfc.status
        Heading(tr("统一契约", "Shared contract"))
        NativeMarkdownView(source: rfc.sharedContract)
        if !rfc.synthesizedBy.isEmpty { Hint("\(rfc.synthesizedBy) · \(rfc.durationMs) ms") }
        ForEach(rfc.agreements, id: \.self) { Text("✓ " + $0) }
        ForEach(Array(rfc.critiques.enumerated()), id: \.offset) { _, c in
            Divider()
            Badge("[\(c.verdict)]", c.verdict == "OK" ? \.good : \.warn)
            Text("\(c.reviewer) → \(c.targetPeer)").fontWeight(.medium)
            Hint("\(c.reviewerCompany) · \(c.durationMs) ms")
            ForEach(c.agreements, id: \.self) { Text(tr("共识：", "Agreement: ") + $0) }
            ForEach(c.disputes, id: \.self) { Text(tr("分歧：", "Dispute: ") + $0) }
            Text(c.rawText).font(theme.mono)
        }
    }

    @ViewBuilder private func work(_ item: WorkItem) -> some View {
        Heading(item.spec.title)
        Hint(item.id + " · " + controlLabel(item.status.phase))
        Text(item.spec.scope)
        Text(item.spec.contract).fontWeight(.medium)
        if !item.spec.deps.isEmpty {
            Hint(tr("依赖：", "Depends on: ") + item.spec.deps.joined(separator: ", "))
        }
        ForEach(Array(item.status.consults.enumerated()), id: \.offset) { _, c in
            VStack(alignment: .leading, spacing: 6) {
                Hint("\(c.fromPeer) → \(c.toPeer) · \(c.toWorkItem) · \(c.durationMs) ms")
                Text(c.question).fontWeight(.medium)
                Text(c.reply)
            }.card(padding: 9)
        }
        ForEach(item.status.attempts, id: \.attempt) { attempt in
            Divider()
            Heading(tr("第 \(attempt.attempt) 版", "Attempt #\(attempt.attempt)"))
            Hint("\(attempt.worker) · \(attempt.workerCompany) · \(attempt.durationMs) ms")
            NativeMarkdownView(source: attempt.outputMarkdown)
            if let review = attempt.review {
                Badge("[\(review.verdict)] " + review.reviewer, review.verdict == "OK" ? \.good : \.warn)
                Hint("\(review.reviewerCompany) · \(review.durationMs) ms")
                Text(review.critique)
            }
        }
    }
}
