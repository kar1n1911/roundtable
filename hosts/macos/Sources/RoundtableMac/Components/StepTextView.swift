import SwiftUI

/// Dense text from models: every numbered step, group heading and note gets a row of its own.
/// Font and color come from the surroundings, as for `Text`.
struct StepTextView: View {
    @Environment(\.rtTheme) private var theme
    private let source: String
    private let isShortened: Bool

    /// A shortened text shows its beginning only. Copying always takes all of it.
    init(_ source: String, isShortened: Bool = false) {
        self.source = source
        self.isShortened = isShortened
    }

    var body: some View {
        let all = StepText.cached(source)
        let blocks = isShortened ? StepPreview.beginning(of: all) : all
        if StepText.hasSteps(blocks) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in row(block, isFirst: index == 0) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
            .contextMenu {
                Button(tr("复制原文", "Copy Original"), systemImage: "doc.on.doc") { FilePanels.copy(source) }
            }
        } else if !blocks.isEmpty {
            prose(isShortened ? blocks.map(\.content).joined(separator: "\n") : source)
        }
    }

    @ViewBuilder private func row(_ block: StepBlock, isFirst: Bool) -> some View {
        switch block {
        case .text(let text):
            prose(text)
        case .heading(let name):
            Text(name).fontWeight(.semibold).padding(.top, isFirst ? 0 : 4)
        case .step(let marker, let depth, let text):
            // Wrapped lines align with the text, not with the number.
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(marker)
                    .font(theme.mono.weight(.regular))
                    .monospacedDigit()
                    .foregroundStyle(theme.muted)
                    .frame(width: theme.bodySize * 1.8)
                    .background(theme.neutral.tint, in: .rect(cornerRadius: 4))
                prose(text)
            }
            .padding(.leading, CGFloat(depth) * (theme.bodySize * 1.8 + 8))
        case .callout(let label, let text):
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Badge(label, \.info)
                    prose(text).frame(minWidth: theme.bodySize * 6, alignment: .leading)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(label).font(theme.small).foregroundStyle(theme.info.ink)
                    prose(text)
                }
            }
            .padding(.top, 4)
        }
    }

    private func prose(_ text: String) -> some View {
        Text(text).lineSpacing(3.5).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
    }
}
