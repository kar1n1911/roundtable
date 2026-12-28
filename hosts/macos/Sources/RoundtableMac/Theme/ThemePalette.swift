import SwiftUI

/// The four built-in styles.
enum VisualStyle: String, CaseIterable, Identifiable {
    case paper, minimal, obsidian, glass

    /// `UserDefaults` key of the chosen style.
    static let storageKey = "rt.mac.style"

    var id: String { rawValue }

    var name: String {
        switch self {
        case .paper: tr("纸墨学术", englishName)
        case .minimal: tr("极简暖灰", englishName)
        case .obsidian: tr("冷峻工程", englishName)
        case .glass: tr("液态玻璃", englishName)
        }
    }

    var englishName: String {
        switch self {
        case .paper: "Editorial Paper"
        case .minimal: "Utilitarian Minimal"
        case .obsidian: "Linear Obsidian"
        case .glass: "Liquid Glass"
        }
    }

    var summary: String {
        switch self {
        case .paper: tr("暖白纸面、墨绿点缀、衬线标题", "Warm paper, green accents, serif titles")
        case .minimal: tr("骨白底色、扁平卡片、炭黑按钮", "Ivory, flat cards, charcoal buttons")
        case .obsidian: tr("高密度深色、细线分隔、薄荷青", "Dense dark layout with mint accents")
        case .glass: tr("深色流光、通透玻璃、清晰正文", "Dark gradients and clear glass")
        }
    }

    var palette: ThemePalette {
        switch self {
        case .paper: .paper
        case .minimal: .minimal
        case .obsidian: .obsidian
        case .glass: .glass
        }
    }
}

/// Text color and background of a status.
struct Tone: Hashable, Sendable {
    var ink: Color
    var tint: Color
}

/// Design tokens of one style. Views use these instead of fixed colors.
struct ThemePalette: Hashable, Sendable {
    var style: VisualStyle
    var colorScheme: ColorScheme

    var canvas: Color
    /// Cards.
    var surface: Color
    /// Fields, code and other insets.
    var raised: Color
    var line: Color
    var ink: Color
    var muted: Color
    var accent: Color
    /// Primary buttons.
    var action: Color
    var actionInk: Color

    var good: Tone
    var warn: Tone
    var danger: Tone
    var info: Tone
    var neutral: Tone

    var headingDesign: Font.Design
    var baseSize: CGFloat
    var bodyDesign: Font.Design = .default
    var scaleDelta: CGFloat = 0
    var bodySize: CGFloat { baseSize + scaleDelta }
    var controlRadius: CGFloat
    var cardRadius: CGFloat
    /// Space inside cards and between them.
    var spacing: CGFloat
    /// Lights behind the canvas. They give the glass something to refract.
    var glows: [Color] = []

    /// Cards and buttons are glass too, not only what floats.
    var isLiquid: Bool { style == .glass }

    var body: Font { .system(size: bodySize, design: bodyDesign) }
    var small: Font { .system(size: bodySize - 2, design: bodyDesign) }
    /// Code, identifiers and metrics.
    var mono: Font { .system(size: bodySize - 1.5, design: .monospaced) }

    func heading(_ size: CGFloat) -> Font {
        .system(size: size + scaleDelta, weight: .semibold, design: headingDesign)
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB, red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
}
