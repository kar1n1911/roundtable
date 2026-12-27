import AppKit
import SwiftUI
import Testing

@testable import RoundtableMac

@Suite struct ThemeTests {
    @Test func palettesFollowTheDesign() {
        #expect(VisualStyle.allCases.map(\.rawValue) == ["paper", "minimal", "obsidian", "glass"])
        #expect(ThemePalette.paper.canvas == Color(hex: 0xFBFBFA))
        #expect(ThemePalette.paper.surface == Color(hex: 0xF2F4F3))
        #expect(ThemePalette.paper.accent == Color(hex: 0x106B59))
        #expect(ThemePalette.paper.warn.ink == Color(hex: 0xAC4C27))
        #expect(ThemePalette.paper.headingDesign == .serif)
        #expect(ThemePalette.minimal.canvas == Color(hex: 0xF7F6F3))
        #expect(ThemePalette.minimal.line == Color(hex: 0xE5E4E0))
        #expect(ThemePalette.minimal.action == Color(hex: 0x111111))
        #expect(ThemePalette.obsidian.canvas == Color(hex: 0x0C0E11))
        #expect(ThemePalette.obsidian.accent == Color(hex: 0x5EEAD4))
        #expect(ThemePalette.glass.canvas == Color(hex: 0x070A14))
        #expect(VisualStyle.allCases.filter { $0.palette.isLiquid } == [.glass])
        #expect(VisualStyle.allCases.map(\.palette.colorScheme) == [.light, .light, .dark, .dark])
    }

    /// WCAG AA for body text: at least 4.5 to 1.
    @Test(arguments: VisualStyle.allCases)
    func textIsReadable(style: VisualStyle) throws {
        let theme = style.palette
        let canvas = try rgb(theme.canvas)
        let surface = blend(try rgb(theme.surface), over: canvas)
        // Text may sit right where a light is brightest.
        let lit = try theme.glows.map { blend(try rgb($0), over: canvas) }
        for background in [canvas, surface] + lit {
            for ink in [theme.ink, theme.muted, theme.accent] {
                #expect(contrast(blend(try rgb(ink), over: background), background) >= 4.5)
            }
        }
        for tone in [theme.good, theme.warn, theme.danger, theme.info, theme.neutral] {
            let tint = blend(try rgb(tone.tint), over: surface)
            #expect(contrast(try rgb(tone.ink), tint) >= 4.5)
        }
        #expect(contrast(try rgb(theme.actionInk), try rgb(theme.action)) >= 4.5)
    }

    private func rgb(_ color: Color) throws -> SIMD4<Double> {
        let value = try #require(NSColor(color).usingColorSpace(.sRGB))
        return [value.redComponent, value.greenComponent, value.blueComponent, value.alphaComponent]
    }

    private func blend(_ top: SIMD4<Double>, over bottom: SIMD4<Double>) -> SIMD4<Double> {
        var result = top * top.w + bottom * (1 - top.w)
        result.w = 1
        return result
    }

    private func contrast(_ first: SIMD4<Double>, _ second: SIMD4<Double>) -> Double {
        let (a, b) = (luminance(first), luminance(second))
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    private func luminance(_ color: SIMD4<Double>) -> Double {
        func linear(_ value: Double) -> Double {
            value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(color.x) + 0.7152 * linear(color.y) + 0.0722 * linear(color.z)
    }
}
