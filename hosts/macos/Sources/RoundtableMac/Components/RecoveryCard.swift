import SwiftUI

/// What to do with work that did not pass: fix only that, or start over. One optional note goes with either.
struct RecoveryCard: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var title: String
    var detail = ""
    /// What was tried before the work came to the user.
    var tried = ""
    /// IDs of what did not pass. Without any there is only the way to start over.
    var items: [String] = []
    @Binding var note: String
    var placeholder: String
    /// What the members may read and change after the work goes on.
    var notice = ""
    var rewriteTitle: String
    var isDisabled = false
    var onSelect: (String) -> Void = { _ in }
    var onFix: @MainActor () async throws -> Void = {}
    /// Goes on where the work stopped. The note is not sent with it.
    var onResume: (@MainActor () async throws -> Void)?
    var onRewrite: @MainActor () async throws -> Void

    /// The engine refuses longer notes.
    private static let limit = 4000

    var body: some View {
        let length = note.unicodeScalars.count
        VStack(alignment: .leading, spacing: 11) {
            Heading(title)
            if !detail.isEmpty { FailureText(detail) }
            if !tried.isEmpty { Hint(tried) }
            if !items.isEmpty {
                FlowLayout(spacing: 6) {
                    ForEach(items, id: \.self) { id in
                        Button(id) { onSelect(id) }
                            .rtButton()
                            .help(tr("查看 \(id)", "Show \(id)"))
                    }
                }
            }
            TextField(placeholder, text: $note, axis: .vertical)
                .lineLimit(2...8)
                .padding(.vertical, 7)
                .fieldStyle()
                .accessibilityLabel(tr("备注", "Note"))
                .help(tr("按 ⌥↩ 换行", "Press ⌥↩ for a new line"))
            if length > Self.limit { Warning(tr("备注过长：\(length) / \(Self.limit)", "Note too long: \(length) / \(Self.limit)")) }
            if !notice.isEmpty { Hint(notice) }
            FlowLayout(spacing: 8) {
                if let onResume {
                    ActionButton(tr("继续执行", "Resume"), symbol: "play.fill", kind: .primary, action: onResume)
                }
                if !items.isEmpty {
                    ActionButton(
                        tr("只修改未通过的内容", "Fix Unpassed Items Only"), symbol: "arrow.clockwise", kind: .primary,
                        action: onFix)
                }
                ActionButton(
                    rewriteTitle, symbol: "square.and.pencil", kind: items.isEmpty && onResume == nil ? .primary : .secondary,
                    action: onRewrite)
            }
            .disabled(isDisabled || !store.isOnline || length > Self.limit)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(needsAttention: true)
    }
}
