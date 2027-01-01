import SwiftUI

/// One stage of the run, opened from the flow: what was asked about it and what it produced.
struct ConvergenceEvidence: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    let run: RunSnapshot
    let evidence: Evidence
    var onSelect: (Evidence) -> Void
    var onClose: () -> Void

    var body: some View {
        let stage = run.target(evidence)
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Heading(stage?.title ?? "").lineLimit(1)
                Spacer(minLength: 4)
                Button(tr("关闭", "Close"), systemImage: "xmark", action: onClose)
                    .labelStyle(.iconOnly)
                    .rtButton(.ghost)
                    .keyboardShortcut(.cancelAction)
                    .disabled(store.isPaletteOpen)
                    .help(tr("关闭 Esc", "Close Esc"))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let stage { StageDialogue(run: run, stage: stage) }
                    content
                }
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
            }
            .id(evidence)
        }
        .background { ColumnBackground() }
    }

    @ViewBuilder private var content: some View {
        switch evidence {
        case .charter: charter
        case .proposal(let id): proposal(id)
        case .rfc: contract
        case .work(let id):
            if let item = run.workItems.first(where: { $0.id == id }) { work(item) }
        case .result: EmptyView()
        }
    }

    @ViewBuilder private var charter: some View {
        let status = run.charter.status
        NativeMarkdownView(source: run.charter.spec.goal)
        if store.project != nil { Text(run.charter.spec.cwd).font(theme.mono) }
        Hint(tr("开始 ", "Started ") + status.startedAt)
        if let end = status.finishedAt { Hint(tr("结束 ", "Finished ") + end) }
        ForEach(run.nodes) { node in
            Text([node.id, node.spec.model, node.spec.role].joined(separator: " · "))
            if let error = node.status.lastError { Text(error).foregroundStyle(theme.danger.ink) }
        }
    }

    @ViewBuilder private func proposal(_ id: String) -> some View {
        FlowLayout(spacing: 5) {
            ForEach(run.proposals) { item in
                Button(item.spec.peer) { if item.id != id { onSelect(.proposal(item.id)) } }
                    .rtButton(item.id == id ? .primary : .ghost)
            }
        }
        if let item = run.proposals.first(where: { $0.id == id }) {
            Hint("\(item.spec.model) · \(controlLabel(item.status.phase)) · \(item.status.durationMs) ms")
            StepTextView(item.status.thesis).fontWeight(.medium)
            ForEach(item.status.proposedTasks, id: \.self) { Text("• " + $0) }
            NativeMarkdownView(source: item.status.rawMarkdown)
        }
    }

    @ViewBuilder private var contract: some View {
        let rfc = run.rfc.status
        Heading(tr("统一契约", "Shared contract"))
        if rfc.sharedContract.isEmpty {
            Hint(controlLabel(rfc.phase))
        } else {
            NativeMarkdownView(source: rfc.sharedContract)
        }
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
        Hint(controlLabel(item.status.phase))
        StepTextView(item.spec.scope)
        StepTextView(item.spec.contract).fontWeight(.medium)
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
