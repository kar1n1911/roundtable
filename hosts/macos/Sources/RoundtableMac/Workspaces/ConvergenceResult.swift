import SwiftUI

/// The page to read: the result first, and folded around it why it can be trusted.
struct ConvergenceResult: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    let run: RunSnapshot
    var onSelect: (Evidence) -> Void

    var body: some View {
        let result = run.delivery.status
        let digest = RunDigest(run)
        VStack(alignment: .leading, spacing: 14) {
            Heading(run.charter.spec.title, size: 20).textSelection(.enabled)
            if let waiting = run.waiting { RunWaitCard(run: run, waiting: waiting) }
            if run.charter.status.phase == "Failed", let last = run.events.last { Warning(Labels.diagnostic(last.message)) }
            if let absent = result.absentSeats, !absent.isEmpty { absence(absent) }
            if !result.executiveSummary.isEmpty { NativeMarkdownView(source: result.executiveSummary) }
            // An open objection must not hide inside the folded part.
            if run.needsRecovery {
                UnpassedRecoveryCard(run: run, onSelect: onSelect)
            } else if !digest.contested.isEmpty {
                contested(digest.contested)
            }
            if !digest.isEmpty { resolutions(digest) }
            if let stage = run.target(.result) { StageDialogue(run: run, stage: stage) }
            if result.unifiedMarkdown.isEmpty {
                if run.running { progress }
            } else {
                actions
                NativeMarkdownView(source: result.unifiedMarkdown)
                if !result.lineage.isEmpty { lineage(result.lineage) }
            }
            if !run.events.isEmpty { EventTimeline(events: run.events) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func absence(_ seats: [String]) -> some View {
        let names = seats.joined(separator: tr("、", ", "))
        return Hint(
            tr(
                "\(names) 因额度不足缺席，结果中没有它们后续的独立意见。",
                "Absent for lack of quota: \(names). The result lacks their later independent opinions."))
    }

    private func contested(_ items: [String]) -> some View {
        FlowLayout(spacing: 6) {
            Warning(tr("\(items.count) 项任务仍有复核异议，请先确认", "Work items with open review objections: \(items.count). Check them first."))
            ForEach(items, id: \.self) { id in Button(id) { onSelect(.work(id)) }.rtButton() }
        }
    }

    private func resolutions(_ digest: RunDigest) -> some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 12) {
                FlowLayout(spacing: 6) {
                    Badge(tr("提案", "Proposals") + " \(digest.proposals)")
                    Badge(tr("互评", "Critiques") + " \(digest.critiques)")
                    Badge(tr("集成任务", "Integrated") + " \(digest.integrated)/\(digest.items)")
                    Badge(tr("同伴复核", "Peer reviews") + " \(digest.reviews)")
                    Badge(tr("其中跨公司", "Cross-company") + " \(digest.crossCompany)", \.info)
                }
                ForEach(Array(run.rfc.status.disputesResolved.enumerated()), id: \.offset) { _, dispute in
                    Divider()
                    VStack(alignment: .leading, spacing: 5) {
                        Text(dispute.topic).fontWeight(.semibold)
                        Text(dispute.positions).foregroundStyle(theme.muted)
                        Label(dispute.resolution, systemImage: "checkmark.circle").foregroundStyle(theme.good.ink)
                    }
                    .textSelection(.enabled)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 10)
        } label: {
            Text(
                tr(
                    "已消解 \(digest.resolved) 处分歧 · \(digest.verified) 项分工核验",
                    "Disagreements resolved: \(digest.resolved) · Work items verified: \(digest.verified)"))
        }
    }

    private var actions: some View {
        HStack(spacing: 8) {
            Heading(store.projectBrief?.hasProject == false ? tr("统一蓝图", "Unified blueprint") : tr("统一结果", "Unified result"))
            Spacer(minLength: 6)
            Button(tr("复制 Markdown", "Copy Markdown"), systemImage: "doc.on.doc") {
                FilePanels.copy(run.delivery.status.unifiedMarkdown)
                store.notify(tr("已复制", "Copied"))
            }
            .rtButton()
            if store.project != nil, run.charter.status.phase == "Completed" {
                ActionButton(tr("转为代码实施计划", "Turn into Code Plan"), kind: .primary) { try await store.draftPlan(from: run) }
                    .disabled(store.isRoomLocked || !store.isOnline)
                    .help(tr("先起草计划，批准后才执行。", "Draft first. Execution requires approval."))
            }
        }
        .padding(.top, 6)
    }

    private var progress: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text(Labels.diagnostic(run.events.last?.message ?? "")).foregroundStyle(theme.muted)
        }
    }

    private func lineage(_ sections: [SectionLineage]) -> some View {
        DisclosureGroup(tr("章节溯源 · \(sections.count) 节", "Section lineage · \(sections.count)")) {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                    Divider()
                    Text(section.heading).fontWeight(.semibold)
                    FlowLayout(spacing: 5) {
                        ForEach(section.sourceWorkItems, id: \.self) { id in
                            Button(id) { onSelect(.work(id)) }.rtButton()
                        }
                        if !section.verifiedBy.isEmpty {
                            Hint(tr("复核：", "Verified by: ") + section.verifiedBy.joined(separator: ", "))
                        }
                    }
                    ForEach(section.resolvedDisputes, id: \.self) { Hint($0) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
        }
    }
}

private struct EventTimeline: View {
    @Environment(\.rtTheme) private var theme
    var events: [ControlEvent]

    var body: some View {
        DisclosureGroup(tr("协调事件 · \(events.count)", "Coordination events · \(events.count)")) {
            LazyVStack(alignment: .leading, spacing: 8) {
                ForEach(events, id: \.seq) { event in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(Labels.diagnostic(event.message))
                        Hint("#\(event.seq) · \(event.reason) · \(event.kind)/\(event.object) · \(event.at)")
                    }
                    .foregroundStyle(event.level == "Warning" ? theme.warn.ink : theme.ink)
                }
            }
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
        }
    }
}
