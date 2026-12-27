import SwiftUI

// Liquid Glass for what floats above the content: composers, pills, popovers and status.
// macOS 14 and 15 get a material with a light upper rim instead.
// Text to read at length stays on a solid plate, see `CardModifier`.

extension View {
    /// Puts the view on a pane of glass. `tint` colors the pane and keeps text on it readable.
    func liquidGlass(in shape: some InsettableShape, tint: Color? = nil, isInteractive: Bool = false) -> some View {
        modifier(LiquidGlassModifier(shape: shape, tint: tint, isInteractive: isInteractive))
    }

    /// Panes with the same id inside one `GlassGroup` flow into each other when one replaces the other.
    func liquidGlassID(_ id: String, in namespace: Namespace.ID) -> some View {
        modifier(LiquidGlassID(id: id, namespace: namespace))
    }

    /// Look of the app's buttons. The Liquid Glass style uses the system's glass buttons.
    func rtButton(_ kind: RTButtonStyle.Kind = .secondary) -> some View { modifier(RTButtonModifier(kind: kind)) }

    /// Fades content that scrolls below a floating bar.
    @ViewBuilder
    func softScrollEdge(_ edges: Edge.Set) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) { scrollEdgeEffectStyle(.soft, for: edges) } else { self }
        #else
        self
        #endif
    }
}

/// Panes that are drawn together, so that they can merge and morph.
struct GlassGroup<Content: View>: View {
    var spacing: CGFloat = 8
    @ViewBuilder var content: Content

    var body: some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content }
        } else {
            content
        }
        #else
        content
        #endif
    }
}

private struct LiquidGlassModifier<S: InsettableShape>: ViewModifier {
    var shape: S
    var tint: Color?
    var isInteractive: Bool

    private func fallback(_ content: Content) -> some View {
        content
            .background(tint ?? .clear, in: shape)
            .background(.ultraThinMaterial, in: shape)
            .overlay {
                shape
                    .strokeBorder(
                        LinearGradient(
                            colors: [.white.opacity(0.35), .white.opacity(0.06)], startPoint: .top, endPoint: .bottom))
                    .allowsHitTesting(false)
            }
            .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
    }

    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            content.glassEffect(.regular.tint(tint).interactive(isInteractive), in: shape)
        } else {
            fallback(content)
        }
        #else
        fallback(content)
        #endif
    }
}

private struct LiquidGlassID: ViewModifier {
    var id: String
    var namespace: Namespace.ID

    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            content.glassEffectID(id, in: namespace)
        } else {
            content.matchedGeometryEffect(id: id, in: namespace)
        }
        #else
        content.matchedGeometryEffect(id: id, in: namespace)
        #endif
    }
}

private struct RTButtonModifier: ViewModifier {
    @Environment(\.rtTheme) private var theme
    var kind: RTButtonStyle.Kind

    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *), theme.isLiquid, kind != .ghost {
            if kind == .primary {
                content.buttonStyle(.glassProminent).tint(theme.action).controlSize(.large)
                    .clipShape(.capsule)
            } else {
                // The accent color would make these as loud as the primary button, and the system picks the
                // label's color to suit the tint, so a dark one keeps it light.
                content.buttonStyle(.glass).tint(kind == .danger ? theme.danger.ink.opacity(0.3) : theme.canvas.opacity(0.35))
                    .controlSize(.large).buttonBorderShape(.capsule)
            }
        } else {
            content.buttonStyle(RTButtonStyle(kind: kind))
        }
        #else
        content.buttonStyle(RTButtonStyle(kind: kind))
        #endif
    }
}
