import SwiftUI

/// A segmented choice. The selection is a drop of glass that flows to the chosen option.
struct GlassPills<Value: Hashable>: View {
    @Environment(\.rtTheme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var glass
    /// Read by VoiceOver.
    var title: String
    @Binding var selection: Value
    var options: [Value]
    var label: (Value) -> String

    init(_ title: String, selection: Binding<Value>, options: [Value], label: @escaping (Value) -> String) {
        self.title = title
        _selection = selection
        self.options = options
        self.label = label
    }

    var body: some View {
        GlassGroup {
            HStack(spacing: 2) {
                ForEach(options, id: \.self) { option in
                    Button {
                        withAnimation(reduceMotion ? nil : .spring(duration: 0.35, bounce: 0.2)) { selection = option }
                    } label: {
                        // Glass covers what lies outside of it, so it has to hold the label itself.
                        if option == selection {
                            pill(option, ink: theme.ink)
                                .liquidGlass(in: .capsule, tint: theme.accent.opacity(0.18), isInteractive: true)
                                .liquidGlassID("selection", in: glass)
                        } else {
                            pill(option, ink: theme.muted)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
        }
        .background(theme.neutral.tint, in: .capsule)
        .fixedSize()
        .accessibilityRepresentation {
            Picker(title, selection: $selection) {
                ForEach(options, id: \.self) { Text(label($0)).tag($0) }
            }
            .pickerStyle(.segmented)
        }
    }

    private func pill(_ option: Value, ink: Color) -> some View {
        Text(label(option))
            .font(theme.textFont(theme.baseSize - 1, weight: .medium))
            .foregroundStyle(ink)
            .padding(.horizontal, 11)
            .frame(height: 24)
            .contentShape(.capsule)
    }
}
