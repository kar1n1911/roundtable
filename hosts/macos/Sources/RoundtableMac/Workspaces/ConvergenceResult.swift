import SwiftUI

struct ConvergenceResult: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    let run: RunSnapshot
    @Binding var selection: Evidence

    var body: some View {
        let rfc = run.rfc.status
        let result = run.delivery.status
        VStack(alignment: .leading, spacing: 14) {
            Heading(run.charter.spec.title, size: 19)
            metrics
            if !result.executiveSummary.isEmpty {
                NativeMarkdownView(source: result.executiveSummary)
            }
            if !rfc.disputesResolved.isEmpty {
                Heading(tr("分歧与裁决", "Disagreements and decisions"))
                ForEach(Array(rfc.disputesResolved.enumerated()), id: \.offset) { _, dispute in
                    VStack(alignment: .leading, spacing: 7) {
                        Text(dispute.topic).fontWeight(.semibold)
                        Text(dispute.positions).foregroundStyle(theme.muted)
                        Label(tr("统一决策", "Decision"), systemImage: "checkmark.circle")
                            .foregroundStyle(theme.good.ink)
                        Text(dispute.resolution)
                    }.textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).card()
                }
            }
            if !result.unifiedMarkdown.isEmpty {
                Heading(tr("统一成果", "Unified result"))
                FlowLayout(spacing: 6) {
                    Button(tr("复制 Markdown", "Copy Markdown")) {
                        FilePanels.copy(result.unifiedMarkdown)
                        store.notify(tr("已复制", "Copied"))
                    }.rtButton()
                    if store.project != nil {
                        Button(tr("转为实施计划", "Draft Plan")) {
                            store.draft.goal = run.charter.spec.goal + "\n\n" + result.executiveSummary
                            store.workspace = .plan
                        }.rtButton(.primary)
                    }
                }
                NativeMarkdownView(source: result.unifiedMarkdown)
                Heading(tr("章节溯源", "Section lineage"))
                ForEach(Array(result.lineage.enumerated()), id: \.offset) { _, section in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(section.heading).fontWeight(.semibold)
                        FlowLayout(spacing: 5) {
                            ForEach(section.sourceWorkItems, id: \.self) { id in
                                Button(id) { selection = .work(id) }.rtButton(.secondary)
                            }
                        }
                        if !section.verifiedBy.isEmpty {
                            Hint(tr("复核：", "Verified by: ") + section.verifiedBy.joined(separator: ", "))
                        }
                        ForEach(section.resolvedDisputes, id: \.self) { Text($0) }
                    }.frame(maxWidth: .infinity, alignment: .leading).card()
                }
            } else if run.running {
                ProgressView().controlSize(.small)
                Text(run.events.last?.message ?? "").foregroundStyle(theme.muted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var metrics: some View {
        let attempts = run.workItems.flatMap(\.status.attempts).filter { $0.review != nil }
        let cross = attempts.count { $0.workerCompany != $0.review?.reviewerCompany }
        let submitted = run.proposals.count { $0.status.phase == "Submitted" }
        let integrated = run.workItems.count { $0.status.phase == "Integrated" }
        return FlowLayout(spacing: 6) {
            Badge(tr("提案", "Proposals") + " \(submitted)/\(run.proposals.count)")
            Badge(tr("交叉审阅", "Critiques") + " \(run.rfc.status.critiques.count)")
            Badge(tr("裁决", "Resolved") + " \(run.rfc.status.disputesResolved.count)")
            Badge(tr("任务", "Work items") + " \(integrated)/\(run.workItems.count)")
            Badge(tr("复核", "Reviews") + " \(attempts.count)")
            Badge(tr("跨公司", "Cross-company") + " \(cross)", \.info)
        }
    }
}
