import SwiftUI

/// The changed lines of one file, side by side or one below the other.
struct DiffRows: View {
    /// Longer files are cut to keep the window responsive.
    private static let limit = 4000

    @Environment(\.rtTheme) private var theme
    private let unified: [DiffLine]
    private let split: [SplitRow]
    private let hiddenCount: Int
    private let isSplit: Bool

    init(file: DiffFile, isSplit: Bool) {
        let visible = Array(file.lines.prefix(Self.limit))
        self.isSplit = isSplit
        unified = isSplit ? [] : visible
        split = isSplit ? DiffParser.split(visible) : []
        hiddenCount = file.lines.count - visible.count
    }

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            if isSplit {
                ForEach(split.indices, id: \.self) { splitRow(split[$0]) }
            } else {
                ForEach(unified.indices, id: \.self) { unifiedRow(unified[$0]) }
            }
            if hiddenCount > 0 {
                Hint(
                    tr(
                        "另有 \(hiddenCount) 行未显示，请在编辑器中查看。",
                        "Open in an editor to see the remaining \(hiddenCount) lines.")
                ).padding(10)
            }
        }
        // Not selectable: each selectable line becomes several AppKit views, which made scrolling and
        // resizing stall, and a selection could not span lines anyway. The header copies the file's changes.
        .font(theme.mono)
    }

    @ViewBuilder
    private func splitRow(_ row: SplitRow) -> some View {
        switch row {
        case .full(let line):
            header(line)
        case .pair(let left, let right):
            HStack(alignment: .top, spacing: 0) {
                side(left, number: left?.oldNumber)
                Divider()
                side(right, number: right?.newNumber)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func side(_ line: DiffLine?, number: Int?) -> some View {
        HStack(alignment: .top, spacing: 6) {
            lineNumber(number)
            text(line)
        }
        .padding(.vertical, 1)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(line.map(background) ?? theme.neutral.tint.opacity(0.35), in: .rect)
    }

    @ViewBuilder
    private func unifiedRow(_ line: DiffLine) -> some View {
        if line.kind == .hunk || line.kind == .meta {
            header(line)
        } else {
            HStack(alignment: .top, spacing: 6) {
                lineNumber(line.oldNumber)
                lineNumber(line.newNumber)
                text(line)
            }
            .padding(.vertical, 1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(background(line), in: .rect)
        }
    }

    private func header(_ line: DiffLine) -> some View {
        Text(line.text)
            .foregroundStyle(theme.muted)
            .padding(.horizontal, 12)
            .padding(.vertical, 3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.info.tint.opacity(0.6), in: .rect)
    }

    private func lineNumber(_ number: Int?) -> some View {
        Text(number.map(String.init) ?? "")
            .foregroundStyle(theme.muted.opacity(0.8))
            .frame(width: 38, alignment: .trailing)
            .accessibilityHidden(true)
    }

    private func text(_ line: DiffLine?) -> some View {
        let marker =
            switch line?.kind {
            case .added: "+"
            case .removed: "−"
            default: " "
            }
        return Text(line.map { "\(marker) \($0.text)" } ?? "")
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func background(_ line: DiffLine) -> Color {
        switch line.kind {
        case .added: theme.good.tint
        case .removed: theme.danger.tint
        default: .clear
        }
    }
}
