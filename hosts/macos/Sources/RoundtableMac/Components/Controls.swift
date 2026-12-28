import SwiftUI

struct RTButtonStyle: ButtonStyle {
    enum Kind { case primary, secondary, ghost, danger }

    var kind = Kind.secondary
    @Environment(\.rtTheme) private var theme
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: theme.controlRadius, style: .continuous)
        configuration.label
            .font(theme.textFont(theme.baseSize - 0.5, weight: .medium))
            .lineLimit(1)
            .foregroundStyle(ink)
            .padding(.horizontal, kind == .ghost ? 7 : 11)
            .frame(minHeight: 28)
            .background(fill, in: shape)
            .overlay(shape.strokeBorder(kind == .secondary || kind == .danger ? theme.line : .clear))
            .contentShape(shape)
            .opacity(isEnabled ? (configuration.isPressed ? 0.75 : 1) : 0.45)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.spring(duration: 0.2), value: configuration.isPressed)
    }

    private var ink: Color {
        switch kind {
        case .primary: theme.actionInk
        case .secondary, .ghost: theme.ink
        case .danger: theme.danger.ink
        }
    }

    private var fill: Color {
        switch kind {
        case .primary: theme.action
        case .secondary, .danger: theme.raised
        case .ghost: .clear
        }
    }
}

/// A button whose action may fail. The error appears as a toast.
struct ActionButton: View {
    @Environment(StudioStore.self) private var store
    private let title: String
    private let symbol: String?
    private let kind: RTButtonStyle.Kind
    private let action: @MainActor () async throws -> Void

    init(
        _ title: String, symbol: String? = nil, kind: RTButtonStyle.Kind = .secondary,
        action: @escaping @MainActor () async throws -> Void
    ) {
        self.title = title
        self.symbol = symbol
        self.kind = kind
        self.action = action
    }

    var body: some View {
        Button {
            store.perform(action)
        } label: {
            HStack(spacing: 5) {
                if let symbol { Image(systemName: symbol).imageScale(.small) }
                Text(title)
            }
        }
        .rtButton(kind)
    }
}

struct Badge: View {
    @Environment(\.rtTheme) private var theme
    var text: String
    var tone: KeyPath<ThemePalette, Tone> = \.neutral

    init(_ text: String, _ tone: KeyPath<ThemePalette, Tone> = \.neutral) {
        self.text = text
        self.tone = tone
    }

    var body: some View {
        Text(text)
            .font(theme.textFont(11, weight: .medium))
            .monospacedDigit()
            .lineLimit(1)
            .fixedSize()
            .foregroundStyle(theme[keyPath: tone].ink)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(theme[keyPath: tone].tint, in: .capsule)
    }
}

/// A file path, identifier or other literal.
struct Chip: View {
    @Environment(\.rtTheme) private var theme
    var text: String
    var tone: KeyPath<ThemePalette, Tone> = \.neutral

    var body: some View {
        Text(text)
            .font(theme.mono)
            .lineLimit(1)
            .truncationMode(.middle)
            .foregroundStyle(theme[keyPath: tone].ink)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(theme[keyPath: tone].tint, in: .rect(cornerRadius: 4))
            .help(text)
    }
}

struct Hint: View {
    @Environment(\.rtTheme) private var theme
    var text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(theme.small).foregroundStyle(theme.muted).fixedSize(horizontal: false, vertical: true)
    }
}

struct Warning: View {
    @Environment(\.rtTheme) private var theme
    var text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle")
            .font(theme.small)
            .foregroundStyle(theme.warn.ink)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
    }
}

struct Heading: View {
    @Environment(\.rtTheme) private var theme
    var text: String
    var size: CGFloat = 16
    init(_ text: String, size: CGFloat = 16) {
        self.text = text
        self.size = size
    }

    var body: some View {
        Text(text).font(theme.heading(size)).accessibilityAddTraits(.isHeader)
    }
}

/// A small dot that pulses while work is running.
struct WorkingDot: View {
    @Environment(\.rtTheme) private var theme

    var body: some View {
        Image(systemName: "circle.fill")
            .font(.system(size: 7))
            .foregroundStyle(theme.accent)
            .symbolEffect(.pulse, options: .repeating)
            .accessibilityHidden(true)
    }
}

/// A labelled field in forms.
struct FormField<Content: View>: View {
    @Environment(\.rtTheme) private var theme
    var label: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(theme.small).foregroundStyle(theme.muted)
            content
        }
    }
}

extension View {
    /// Look of single-line text fields.
    func fieldStyle() -> some View { modifier(FieldModifier()) }
}

private struct FieldModifier: ViewModifier {
    @Environment(\.rtTheme) private var theme

    func body(content: Content) -> some View {
        content
            .textFieldStyle(.plain)
            .padding(.horizontal, 9)
            .frame(minHeight: 28)
            .background(theme.raised, in: .rect(cornerRadius: theme.controlRadius))
            .overlay(RoundedRectangle(cornerRadius: theme.controlRadius).strokeBorder(theme.line))
    }
}
