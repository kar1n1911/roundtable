import SwiftUI

/// A text area that grows with its content up to a limit.
struct ComposerEditor: View {
    @Environment(\.rtTheme) private var theme
    @Binding var text: String
    var placeholder: String
    var minHeight: CGFloat = 44
    var maxHeight: CGFloat = 220
    /// The engine refuses longer texts.
    var limit = 4000
    var focusesOnAppear = false
    @FocusState private var isFocused: Bool

    /// `TextEditor` insets its text by this much.
    private static let inset: CGFloat = 5

    var body: some View {
        // The text sizes the editor: `TextEditor` itself takes whatever it is offered.
        Text(text.isEmpty ? placeholder : text + " ")
            .foregroundStyle(theme.muted)
            .opacity(text.isEmpty ? 1 : 0)
            .padding(.horizontal, Self.inset)
            .frame(maxWidth: .infinity, minHeight: minHeight, maxHeight: maxHeight, alignment: .topLeading)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityHidden(true)
            .overlay {
                TextEditor(text: $text)
                    .font(theme.body)
                    .scrollContentBackground(.hidden)
                    .accessibilityLabel(placeholder)
                    .focused($isFocused)
            }
            .task {
                guard focusesOnAppear else { return }
                // Focus moves only after the editor is in the window.
                try? await Task.sleep(for: .milliseconds(50))
                if !Task.isCancelled { isFocused = true }
            }
            .font(theme.body)
            .overlay(alignment: .bottomTrailing) {
                if text.unicodeScalars.count > limit * 9 / 10 {
                    Badge(
                        "\(text.unicodeScalars.count) / \(limit)",
                        text.unicodeScalars.count > limit ? \.danger : \.neutral)
                }
            }
    }
}
