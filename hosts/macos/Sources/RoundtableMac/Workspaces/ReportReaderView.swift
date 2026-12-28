import SwiftUI
import UniformTypeIdentifiers

/// Published stages of one round and the actions that build on them. Used by 想法 and 历史.
struct ReportReaderView: View {
    enum Mode: String, CaseIterable {
        case arena = "并排盲审竞技场"
        case reader = "单栏沉浸精读"
        var label: String { tr(rawValue, self == .arena ? "Side by side" : "Single column") }
    }

    @Environment(StudioStore.self) private var store
    var item: StudyHistoryItem

    @AppStorage("rt.mac.readerMode") private var mode = Mode.arena
    @AppStorage("rt.mac.showsAuthors") private var showsAuthors = false
    @State private var chosenPhase: String?

    init(item: StudyHistoryItem, initialPhase: String? = nil) {
        self.item = item
        _chosenPhase = State(initialValue: initialPhase)
    }

    var body: some View {
        let phase = chosenPhase.flatMap { item.phases.contains($0) ? $0 : nil } ?? item.phases.last ?? ""
        VStack(alignment: .leading, spacing: 12) {
            FlowLayout(spacing: 8) {
                GlassPills(
                    tr("阶段", "Phase"), selection: Binding(get: { phase }, set: { chosenPhase = $0 }),
                    options: item.phases
                ) { Labels.phase($0) }
                ActionButton(tr("复制 Markdown", "Copy Markdown"), symbol: "doc.on.doc") {
                    FilePanels.copy(try await store.markdown(of: item))
                    store.notify(
                        tr(
                            "已复制 \(Labels.shortRound(item.round)) 的全部公开阶段",
                            "Copied all published phases of \(Labels.shortRound(item.round))"))
                }
                ActionButton(tr("导出 Markdown 文件…", "Export Markdown…"), symbol: "square.and.arrow.down", action: export)
            }
            Loaded(
                key: "\(store.room)/\(item.round)/\(phase)", loadingText: tr("正在读取已公开的稿件…", "Loading published drafts…")
            ) {
                try await store.loadReport(round: item.round, phase: phase)
            } content: { documents in
                if documents.count > 1 {
                    HStack {
                        GlassPills(
                            tr("阅读方式", "Reading mode"), selection: $mode, options: Mode.allCases
                        ) { $0.label }
                        Spacer()
                        Toggle(tr("显示作者", "Show authors"), isOn: $showsAuthors).toggleStyle(.checkbox)
                    }
                }
                ReportDocuments(
                    documents: documents, isArena: mode == .arena && documents.count > 1,
                    showsAuthors: showsAuthors || documents.count == 1)
            }
            if !store.isRoomLocked { continuation(from: phase) }
        }
    }

    private func continuation(from phase: String) -> some View {
        FlowLayout(spacing: 8) {
            ForEach(ContinuationKind.allCases, id: \.self) { kind in
                ActionButton(kind.label) { store.continueStudy(round: item.round, phase: phase, kind: kind) }
            }
            if store.project != nil {
                ActionButton(tr("据此生成计划", "Draft Plan from Report"), symbol: "arrow.right", kind: .primary) {
                    try await store.planFromReport(item)
                }
            }
        }
    }

    private func export() async throws {
        let text = try await store.markdown(of: item)
        let name =
            item.question.isEmpty ? tr("圆桌报告", "Roundtable Report") : String(item.question.shortened(to: 40).prefix(40))
        if try FilePanels.save(text, name: "\(name).md", type: .markdown) {
            store.notify(tr("已导出报告", "Report exported"))
        }
    }
}

/// Side by side for comparing anonymous answers, or one at a time for reading.
private struct ReportDocuments: View {
    @Environment(\.rtTheme) private var theme
    var documents: [PublishedDocument]
    var isArena: Bool
    var showsAuthors: Bool
    @State private var selected: String?

    var body: some View {
        if documents.isEmpty {
            Hint(tr("这个阶段没有稿件。", "No drafts in this phase."))
        } else if isArena {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 300), spacing: 14, alignment: .top)], spacing: 14) {
                ForEach(documents) { DocumentCard(document: $0, showsAuthor: showsAuthors) }
            }
        } else {
            let document = documents.first { $0.label == selected } ?? documents[0]
            VStack(alignment: .leading, spacing: 12) {
                if documents.count > 1 {
                    GlassPills(
                        tr("席位", "Seats"), selection: Binding(get: { document.label }, set: { selected = $0 }),
                        options: documents.map(\.label)
                    ) { tr("席位 \($0)", "Seat \($0)") }
                }
                DocumentCard(document: document, showsAuthor: showsAuthors)
            }
        }
    }
}

private struct DocumentCard: View {
    @Environment(\.rtTheme) private var theme
    var document: PublishedDocument
    var showsAuthor: Bool

    var body: some View {
        let verdict = Verdict(document.body)
        VStack(alignment: .leading, spacing: 11) {
            HStack {
                Text(document.label)
                    .font(theme.mono.weight(.semibold))
                    .foregroundStyle(theme.accent)
                    .padding(.horizontal, 7)
                    .frame(minWidth: 24, minHeight: 24)
                    .background(theme.accent.opacity(0.13), in: .capsule)
                Text(showsAuthor ? document.who : tr("匿名席位", "Anonymous")).foregroundStyle(theme.muted).lineLimit(1)
                Spacer()
                if let verdict {
                    Badge(
                        verdict == .dispute ? tr("DISPUTE 有争议", "DISPUTE") : tr("OK 无争议", "OK"),
                        verdict == .dispute ? \.danger : \.good)
                }
            }
            Divider()
            NativeMarkdownView(source: Verdict.removingLeadingMark(from: document.body))
                // Long lines are hard to read.
                .frame(maxWidth: 780, alignment: .leading)
        }
        .card(needsAttention: verdict == .dispute, isSolid: true)
    }
}

/// Reviewers open with `[OK]` or `[DISPUTE]`. A dispute anywhere in the text counts too.
enum Verdict: Equatable {
    case ok, dispute

    init?(_ body: String) {
        if body.contains("[DISPUTE]") {
            self = .dispute
        } else if body.trimmed.hasPrefix("[OK]") {
            self = .ok
        } else {
            return nil
        }
    }

    /// The heading shows the verdict, so the text need not repeat it.
    static func removingLeadingMark(from body: String) -> String {
        body.trimmed.replacing(/^\[(?:OK|DISPUTE)\]\s*/, with: "")
    }
}
