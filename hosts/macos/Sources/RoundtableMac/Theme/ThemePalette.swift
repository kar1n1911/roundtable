import SwiftUI

/// The four built-in styles.
enum VisualStyle: String, CaseIterable, Identifiable {
    case paper, minimal, obsidian, glass

    /// `UserDefaults` key of the chosen style.
    static let storageKey = "rt.mac.style"

    var id: String { rawValue }

    var name: String {
        switch self {
        case .paper: "纸墨学术"
        case .minimal: "极简暖灰"
        case .obsidian: "冷峻工程"
        case .glass: "液态玻璃"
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
        case .paper: "暖白纸面、墨绿点缀、衬线标题"
        case .minimal: "骨白底色、扁平卡片、炭黑按钮"
        case .obsidian: "高密度深色、细线分隔、薄荷青"
        case .glass: "深色流光、通透玻璃、清晰正文"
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
    var bodySize: CGFloat
    var controlRadius: CGFloat
    var cardRadius: CGFloat
    /// Space inside cards and between them.
    var spacing: CGFloat
    /// Lights behind the canvas. They give the glass something to refract.
    var glows: [Color] = []

    /// Cards and buttons are glass too, not only what floats.
    var isLiquid: Bool { style == .glass }

    var body: Font { .system(size: bodySize) }
    var small: Font { .system(size: bodySize - 2) }
    /// Code, identifiers and metrics.
    var mono: Font { .system(size: bodySize - 1.5, design: .monospaced) }

    func heading(_ size: CGFloat) -> Font {
        .system(size: size, weight: .semibold, design: headingDesign)
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB, red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
}
