import SwiftUI

/// Read-only viewer for a delivered plan: a file tree and the changes of the chosen file.
struct NativeDiffViewer: View {
    enum Mode: String, CaseIterable {
        case split = "并排"
        case unified = "合并"
        var label: String { tr(rawValue, self == .split ? "Side by side" : "Unified") }
    }

    @Environment(\.rtTheme) private var theme
    var diff: PlanDiff
    var project: ProjectRef?

    @AppStorage("rt.mac.diffMode") private var mode = Mode.split
    @State private var selectedPath: String?
    private let files: [DiffFile]

    init(diff: PlanDiff, project: ProjectRef?) {
        self.diff = diff
        self.project = project
        files = DiffParser.parse(diff.patch)
    }

    var body: some View {
        let selected = files.first { $0.path == selectedPath } ?? files.first
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 9) {
                Text(tr("改动 \(files.count) 个文件", "Files changed: \(files.count)")).fontWeight(.medium)
                LineCounts(added: files.map(\.added).reduce(0, +), removed: files.map(\.removed).reduce(0, +))
                Chip(text: diff.branch)
                Spacer()
                GlassPills(
                    tr("显示方式", "View"), selection: $mode, options: Mode.allCases
                ) { $0.label }
            }
            .padding(12)
            Divider()
            if let selected {
                HStack(alignment: .top, spacing: 0) {
                    DiffFileTree(files: files, selected: selected.path) { selectedPath = $0 }
                        .frame(width: 210)
                    Divider()
                    VStack(alignment: .leading, spacing: 0) {
                        FileHeader(file: selected, project: project)
                        DiffRows(file: selected, isSplit: mode == .split).id(selected.path)
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                }
            } else {
                Hint(tr("没有可显示的改动。", "No changes to show.")).padding(14)
            }
        }
        .card(padding: 0, isSolid: true)
    }
}

private struct LineCounts: View {
    @Environment(\.rtTheme) private var theme
    var added: Int
    var removed: Int

    var body: some View {
        HStack(spacing: 5) {
            Text("+\(added)").foregroundStyle(theme.good.ink)
            Text("−\(removed)").foregroundStyle(theme.danger.ink)
        }
        .font(theme.mono)
        .fixedSize()
    }
}

/// Files grouped by folder.
private struct DiffFileTree: View {
    @Environment(\.rtTheme) private var theme
    var files: [DiffFile]
    var selected: String
    var onSelect: (String) -> Void

    var body: some View {
        let folders = Dictionary(grouping: files) { ($0.path as NSString).deletingLastPathComponent }
        VStack(alignment: .leading, spacing: 2) {
            ForEach(folders.keys.sorted(), id: \.self) { folder in
                Label(folder.isEmpty ? tr("项目根目录", "Project root") : folder, systemImage: "folder")
                    .font(theme.small)
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
                    .truncationMode(.head)
                    .padding(.top, 5)
                ForEach(folders[folder] ?? []) { file in
                    Button {
                        onSelect(file.path)
                    } label: {
                        HStack {
                            Text((file.path as NSString).lastPathComponent).font(theme.mono).lineLimit(1)
                            Spacer(minLength: 4)
                            LineCounts(added: file.added, removed: file.removed)
                        }
                        .padding(.horizontal, 8)
                        .frame(height: 26)
                        .background(
                            file.path == selected ? theme.accent.opacity(0.13) : .clear, in: .rect(cornerRadius: 5)
                        )
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .help(file.path)
                    .accessibilityAddTraits(file.path == selected ? .isSelected : [])
                }
            }
        }
        .padding(9)
    }
}

private struct FileHeader: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var file: DiffFile
    var project: ProjectRef?

    var body: some View {
        HStack {
            Text(file.path).font(theme.mono).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
            Spacer()
            if let project {
                ForEach(ProjectApp.installed.filter(\.opensFiles)) { app in
                    ActionButton(app.label, symbol: "arrow.up.forward.app", kind: .ghost) {
                        try await app.open(project.url.appending(path: file.path))
                    }
                }
            }
        }
        .padding(.horizontal, 12)
        .frame(height: 36)
    }
}
