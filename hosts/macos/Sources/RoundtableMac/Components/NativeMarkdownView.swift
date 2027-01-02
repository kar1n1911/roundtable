import SwiftUI

/// Renders model output natively. Nothing in it can run: unknown syntax and HTML stay text.
struct NativeMarkdownView: View {
    @Environment(\.rtTheme) private var theme
    var source: String

    /// Longer documents lay out only what is close to the visible part.
    static let eagerLimit = 40

    var body: some View {
        let blocks = MarkdownParser.cached(source)
        let spacing = theme.bodySize * 0.8
        Group {
            if blocks.count > Self.eagerLimit {
                LazyVStack(alignment: .leading, spacing: spacing) { rows(blocks) }
            } else {
                VStack(alignment: .leading, spacing: spacing) { rows(blocks) }
            }
        }
        .lineSpacing(theme.bodySize * 0.28)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func rows(_ blocks: [MarkdownBlock]) -> some View {
        ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in view(for: block) }
    }

    @ViewBuilder
    private func view(for block: MarkdownBlock) -> some View {
        switch block {
        case .heading(let level, let text):
            Text(inline(text))
                .font(theme.heading(theme.baseSize + CGFloat(max(1, 9 - level * 2))))
                .padding(.top, 4)
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let text):
            paragraph(text)
        case .quote(let text):
            paragraph(text)
                .foregroundStyle(theme.muted)
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Capsule().fill(theme.accent.opacity(0.5)).frame(width: 3) }
        case .list(let ordered, let start, let items):
            list(items, ordered: ordered, start: start)
        case .table(let header, let rows):
            MarkdownTable(header: header, rows: rows)
        case .code(let language, let text):
            CodeBlock(text: text, language: language)
        case .math(let tex):
            MathBlock(tex: tex)
        case .rule:
            Divider()
        }
    }

    private func inline(_ text: String) -> AttributedString { InlineMarkdown.attributed(text, theme: theme) }

    private func paragraph(_ text: String) -> some View {
        Text(inline(text)).fixedSize(horizontal: false, vertical: true)
    }

    private func list(_ items: [MarkdownBlock.ListItem], ordered: Bool, start: Int) -> some View {
        let markers = Self.markers(items, ordered: ordered, start: start)
        return VStack(alignment: .leading, spacing: 5) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text(markers[index])
                        .monospacedDigit()
                        .foregroundStyle(theme.muted)
                        .frame(minWidth: 16, alignment: .trailing)
                    paragraph(item.text)
                }
                .padding(.leading, CGFloat(item.depth) * 18)
            }
        }
    }

    /// Nested items do not count towards the outer numbers.
    static func markers(_ items: [MarkdownBlock.ListItem], ordered: Bool, start: Int) -> [String] {
        var next = start
        return items.map { item in
            guard ordered, item.depth == 0 else { return "•" }
            defer { next += 1 }
            return "\(next)."
        }
    }
}

struct CodeBlock: View {
    @Environment(\.rtTheme) private var theme
    var text: String
    var language = ""
    @State private var isCopied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? tr("代码", "Code") : language).font(theme.small).foregroundStyle(theme.muted)
                Spacer()
                Button(
                    isCopied ? tr("已复制", "Copied") : tr("复制", "Copy"),
                    systemImage: isCopied ? "checkmark" : "doc.on.doc"
                ) {
                    FilePanels.copy(text)
                    isCopied = true
                }
                .buttonStyle(.plain)
                .font(theme.small)
                .foregroundStyle(theme.muted)
                .task(id: isCopied) {
                    guard isCopied else { return }
                    try? await Task.sleep(for: .seconds(2))
                    isCopied = false
                }
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 6)
            ScrollView(.horizontal) {
                Text(text)
                    .font(theme.mono)
                    .textSelection(.enabled)
                    .fixedSize()
                    .padding(.horizontal, 11)
                    .padding(.bottom, 10)
            }
        }
        .background(theme.neutral.tint.opacity(0.6), in: .rect(cornerRadius: theme.controlRadius))
        .overlay(RoundedRectangle(cornerRadius: theme.controlRadius).strokeBorder(theme.line))
    }
}

private struct MathBlock: View {
    @Environment(\.rtTheme) private var theme
    var tex: String

    var body: some View {
        ScrollView(.horizontal) {
            Text(MathText.render(tex))
                .font(.system(size: theme.bodySize + 4, design: .serif).italic())
                .multilineTextAlignment(.center)
                .fixedSize()
                .padding(.vertical, 10)
                .padding(.horizontal, 16)
                .containerRelativeFrame(.horizontal, alignment: .center) { width, _ in width }
        }
        .background(theme.accent.opacity(0.05), in: .rect(cornerRadius: theme.controlRadius))
        .help(tex)
        .contextMenu { Button(tr("复制 LaTeX", "Copy LaTeX")) { FilePanels.copy(tex) } }
    }
}

private struct MarkdownTable: View {
    @Environment(\.rtTheme) private var theme
    var header: [String]
    var rows: [[String]]

    /// Text wraps within the page until the columns would get narrower than this. Then the table scrolls.
    private static let narrowestColumn: CGFloat = 120

    var body: some View {
        ScrollView(.horizontal) {
            Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 7) {
                GridRow { cells(header) }.fontWeight(.semibold)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    Divider()
                    GridRow { cells(row) }
                }
            }
            .padding(11)
            .containerRelativeFrame(.horizontal, alignment: .topLeading) { width, _ in
                max(width, CGFloat(header.count) * Self.narrowestColumn)
            }
        }
        .overlay(RoundedRectangle(cornerRadius: theme.controlRadius).strokeBorder(theme.line))
    }

    private func cells(_ texts: [String]) -> some View {
        ForEach(Array(texts.enumerated()), id: \.offset) { _, text in
            Text(InlineMarkdown.attributed(text, theme: theme)).fixedSize(horizontal: false, vertical: true)
        }
    }
}
