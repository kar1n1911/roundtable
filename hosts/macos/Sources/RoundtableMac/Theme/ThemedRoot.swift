import SwiftUI

extension EnvironmentValues {
    @Entry var rtLanguage: ResolvedLanguage = .zh
    @Entry var rtTheme = ThemePalette.paper
}

extension View {
    /// Applies the chosen style to a window. Every scene needs it once.
    func themedRoot() -> some View { modifier(ThemedRoot()) }

    /// For popovers. Those of a toolbar get no theme from the window, and the system's glass alone is too pale for text.
    func themedPopover() -> some View { modifier(PopoverBackground()).themedRoot() }
}

extension VisualStyle {
    @MainActor func applyAppearance() {
        NSApplication.shared.appearance = NSAppearance(named: palette.colorScheme == .dark ? .darkAqua : .aqua)
    }
}

private struct ThemedRoot: ViewModifier {
    @AppStorage(AppLanguage.storageKey) private var language = AppLanguage.system
    @AppStorage(AppFont.storageKey) private var family = AppFont.theme
    @AppStorage(AppFontScale.storageKey) private var scale = AppFontScale.regular
    @AppStorage(VisualStyle.storageKey) private var style = VisualStyle.paper

    func body(content: Content) -> some View {
        let theme = style.palette.applying(font: family, scale: scale)
        let resolved = language.resolve()
        content
            .environment(\.rtLanguage, resolved)
            .environment(\.locale, resolved.locale)
            .onChange(of: language, initial: true) { L10n.shared.select(language) }
            .environment(\.rtTheme, theme)
            .environment(\.colorScheme, theme.colorScheme)
            .tint(theme.accent)
            .font(theme.body)
            .foregroundStyle(theme.ink)
            .animation(.spring(duration: 0.4), value: style)
            // AppKit controls, menus and popovers follow the app's appearance, also while it runs.
            .onChange(of: style) { _, chosen in chosen.applyAppearance() }
    }
}

private struct PopoverBackground: ViewModifier {
    @Environment(\.rtTheme) private var theme

    func body(content: Content) -> some View {
        content.presentationBackground(theme.canvas.opacity(0.7))
    }
}

/// Window background, with the lights of the Liquid Glass style.
struct CanvasBackground: View {
    @Environment(\.rtTheme) private var theme
    private static let centers = [UnitPoint(x: 0.12, y: 0.05), UnitPoint(x: 0.95, y: 0.3), UnitPoint(x: 0.35, y: 1.05)]

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                theme.canvas
                ForEach(Array(zip(theme.glows, Self.centers).enumerated()), id: \.offset) { _, light in
                    RadialGradient(
                        colors: [light.0, .clear], center: light.1, startRadius: 0,
                        endRadius: max(proxy.size.width, proxy.size.height) * 0.6)
                }
            }
        }
        .ignoresSafeArea()
    }
}

/// Sidebar and inspector. The system's gray would outshine a dark canvas.
struct ColumnBackground: View {
    @Environment(\.rtTheme) private var theme

    var body: some View {
        ZStack {
            theme.canvas
            theme.surface
        }
        .ignoresSafeArea()
    }
}

/// The surface of cards. In the Liquid Glass style they are glass, unless their text needs a solid plate.
struct CardModifier: ViewModifier {
    @Environment(\.rtTheme) private var theme
    var needsAttention = false
    var padding: CGFloat?
    var isSolid = false

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
        let border = needsAttention ? theme.warn.ink.opacity(0.55) : theme.line
        let card =
            content
            .padding(padding ?? theme.spacing)
            .frame(maxWidth: .infinity, alignment: .leading)
        if theme.isLiquid, !isSolid {
            card
                // Behind the content, so that the text itself stays untouched.
                .background { Color.clear.liquidGlass(in: shape, tint: theme.surface.opacity(0.5)) }
                .overlay { if needsAttention { shape.strokeBorder(border) } }
        } else {
            card
                .background(theme.surface, in: shape)
                .overlay(shape.strokeBorder(border))
        }
    }
}

extension View {
    /// `isSolid` is for long text, code and cards that come in large numbers.
    func card(needsAttention: Bool = false, padding: CGFloat? = nil, isSolid: Bool = false) -> some View {
        modifier(CardModifier(needsAttention: needsAttention, padding: padding, isSolid: isSolid))
    }
}
