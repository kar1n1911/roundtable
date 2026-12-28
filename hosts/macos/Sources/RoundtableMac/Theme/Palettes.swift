import SwiftUI

extension Tone {
    fileprivate init(_ ink: UInt32, on tint: UInt32) {
        self.init(ink: Color(hex: ink), tint: Color(hex: tint))
    }

    /// Dark styles tint with the text color itself.
    fileprivate init(glowing ink: UInt32) {
        self.init(ink: Color(hex: ink), tint: Color(hex: ink, opacity: 0.13))
    }
}

extension ThemePalette {
    static let paper = ThemePalette(
        style: .paper, colorScheme: .light,
        canvas: Color(hex: 0xFBFBFA), surface: Color(hex: 0xF2F4F3), raised: Color(hex: 0xFFFFFF),
        line: Color(hex: 0xDCE1DF), ink: Color(hex: 0x1B2422), muted: Color(hex: 0x56645F),
        accent: Color(hex: 0x106B59), action: Color(hex: 0x106B59), actionInk: .white,
        good: Tone(0x106B59, on: 0xDCEFE8), warn: Tone(0xAC4C27, on: 0xF8E9E1),
        danger: Tone(0xA02C2C, on: 0xF8E4E2), info: Tone(0x2B5F83, on: 0xE2EDF4),
        neutral: Tone(0x56645F, on: 0xE4E9E7),
        headingDesign: .serif, baseSize: 13.5, controlRadius: 7, cardRadius: 10, spacing: 16)

    static let minimal = ThemePalette(
        style: .minimal, colorScheme: .light,
        canvas: Color(hex: 0xF7F6F3), surface: Color(hex: 0xFFFFFF), raised: Color(hex: 0xF4F3EF),
        line: Color(hex: 0xE5E4E0), ink: Color(hex: 0x111111), muted: Color(hex: 0x66645F),
        accent: Color(hex: 0x111111), action: Color(hex: 0x111111), actionInk: .white,
        good: Tone(0x346538, on: 0xEDF3EC), warn: Tone(0x8A5B00, on: 0xFBF3DB),
        danger: Tone(0x9F2F2D, on: 0xFDEBEC), info: Tone(0x1F6C9F, on: 0xE1F3FE),
        neutral: Tone(0x5F5D58, on: 0xEFEEEA),
        headingDesign: .serif, baseSize: 13.5, controlRadius: 6, cardRadius: 8, spacing: 16)

    static let obsidian = ThemePalette(
        style: .obsidian, colorScheme: .dark,
        canvas: Color(hex: 0x0C0E11), surface: Color(hex: 0x15181E), raised: Color(hex: 0x1D222A),
        line: .white.opacity(0.08), ink: Color(hex: 0xE4E8ED), muted: Color(hex: 0x8F99A6),
        accent: Color(hex: 0x5EEAD4), action: Color(hex: 0x5EEAD4), actionInk: Color(hex: 0x06231E),
        good: Tone(glowing: 0x5EEAD4), warn: Tone(glowing: 0xF5B861),
        danger: Tone(glowing: 0xF58A8A), info: Tone(glowing: 0x8AB8F0),
        neutral: Tone(ink: Color(hex: 0xA3ACB8), tint: .white.opacity(0.07)),
        headingDesign: .default, baseSize: 12.5, controlRadius: 5, cardRadius: 6, spacing: 12)

    static let glass = ThemePalette(
        style: .glass, colorScheme: .dark,
        canvas: Color(hex: 0x070A14), surface: Color(hex: 0x0F1422, opacity: 0.86),
        raised: .white.opacity(0.07), line: .white.opacity(0.12), ink: Color(hex: 0xF1F4F9),
        muted: Color(hex: 0xAEB7C6), accent: Color(hex: 0x9CC4FF), action: Color(hex: 0x2563EB), actionInk: .white,
        good: Tone(glowing: 0x8FE0B8), warn: Tone(glowing: 0xF2C27E),
        danger: Tone(glowing: 0xF7A3A3), info: Tone(glowing: 0x9CC4FF),
        neutral: Tone(ink: Color(hex: 0xB4BCCA), tint: .white.opacity(0.09)),
        headingDesign: .default, baseSize: 13.5, controlRadius: 10, cardRadius: 18, spacing: 16,
        glows: [
            Color(hex: 0x2F6BFF, opacity: 0.42), Color(hex: 0x8A3FFC, opacity: 0.34),
            Color(hex: 0x0FA3A3, opacity: 0.30),
        ])
}
