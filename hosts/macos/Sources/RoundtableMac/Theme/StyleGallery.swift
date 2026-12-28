import SwiftUI

/// Picks a style from four small previews, each drawn with its own colors.
struct StyleGallery: View {
    @AppStorage(VisualStyle.storageKey) private var selected = VisualStyle.paper
    @Environment(\.rtTheme) private var theme
    @AppStorage(AppFont.storageKey) private var family = AppFont.theme
    @AppStorage(AppFontScale.storageKey) private var scale = AppFontScale.regular
    @Namespace private var glass

    var body: some View {
        GlassGroup { grid }
    }

    private var grid: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())], spacing: 12) {
            ForEach(VisualStyle.allCases) { style in
                Button {
                    withAnimation(.spring(duration: 0.4)) { selected = style }
                } label: {
                    // Glass covers what lies outside of it, so it has to hold the preview itself.
                    if style == selected {
                        card(style)
                            .liquidGlass(
                                in: .rect(cornerRadius: 14), tint: theme.accent.opacity(0.12), isInteractive: true
                            )
                            .liquidGlassID("selection", in: glass)
                    } else {
                        card(style)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(style == selected ? .isSelected : [])
            }
        }
    }

    private func card(_ style: VisualStyle) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            StylePreview(palette: style.palette.applying(font: family, scale: scale))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(theme.line))
            HStack {
                Text(style.name).fontWeight(.medium)
                Spacer()
                if style == selected { Image(systemName: "checkmark").foregroundStyle(theme.accent) }
            }
            Text(style.summary).font(theme.small).foregroundStyle(theme.muted)
        }
        .padding(8)
        .contentShape(.rect)
    }
}

private struct StylePreview: View {
    var palette: ThemePalette

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 5) {
                Capsule().fill(palette.accent).frame(width: 22, height: 4)
                ForEach(0..<3, id: \.self) { _ in Capsule().fill(palette.muted.opacity(0.4)).frame(width: 26, height: 3)
                }
                Spacer()
            }
            .padding(8)
            .background(palette.raised)
            VStack(alignment: .leading, spacing: 6) {
                Text("Aa 圆桌").font(palette.heading(14)).foregroundStyle(palette.ink)
                HStack(spacing: 5) {
                    Capsule().fill(palette.action).frame(width: 26, height: 8)
                    Capsule().fill(palette.warn.tint).frame(width: 18, height: 8)
                    Capsule().fill(palette.good.tint).frame(width: 18, height: 8)
                }
                .padding(7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.surface, in: .rect(cornerRadius: palette.cardRadius * 0.6))
                .overlay(RoundedRectangle(cornerRadius: palette.cardRadius * 0.6).strokeBorder(palette.line))
            }
            .padding(9)
        }
        .frame(height: 78)
        .background { CanvasBackground().environment(\.rtTheme, palette) }
        .clipShape(.rect(cornerRadius: 8))
    }
}
