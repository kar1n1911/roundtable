import SwiftUI

enum AppFont: String, CaseIterable, Identifiable, Sendable {
    case theme, sans, serif, rounded, mono
    static let storageKey = "rt.mac.font"
    var id: String { rawValue }

    var name: String {
        switch self {
        case .theme: tr("跟随风格", "Style Default")
        case .sans: tr("现代无衬线", "Modern Sans")
        case .serif: tr("人文衬线", "Editorial Serif")
        case .rounded: tr("温润圆体", "Rounded")
        case .mono: tr("工程等宽", "Monospace")
        }
    }

    var design: Font.Design {
        switch self {
        case .theme, .sans: .default
        case .serif: .serif
        case .rounded: .rounded
        case .mono: .monospaced
        }
    }
}

enum AppFontScale: String, CaseIterable, Identifiable, Sendable {
    case compact, regular, large
    static let storageKey = "rt.mac.fontScale"
    var id: String { rawValue }

    var name: String {
        switch self {
        case .compact: tr("紧凑", "Compact")
        case .regular: tr("标准", "Default")
        case .large: tr("舒展", "Large")
        }
    }

    var delta: CGFloat {
        switch self {
        case .compact: -1
        case .regular: 0
        case .large: 1.5
        }
    }
}

extension ThemePalette {
    func applying(font: AppFont, scale: AppFontScale) -> Self {
        var result = self
        result.bodyDesign = font.design
        result.headingDesign = font == .theme ? style.palette.headingDesign : font.design
        result.scaleDelta = scale.delta
        return result
    }

    func textFont(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size + scaleDelta, weight: weight, design: bodyDesign)
    }
}
