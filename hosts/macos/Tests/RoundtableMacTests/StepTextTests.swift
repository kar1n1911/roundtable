import AppKit
import SwiftUI
import Testing

@testable import RoundtableMac

/// The cases are shared with `ui/tests/step-text.test.mjs`, so both clients split the same way.
@MainActor
@Suite struct StepTextTests {
    struct Case: Decodable {
        var name: String
        var source: String
        var blocks: [[JSONValue]]
    }

    static func cases() throws -> [Case] {
        let root = (0..<5).reduce(URL(filePath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let file = root.appending(path: "ui/tests/fixtures/step-text.json")
        return try JSONDecoder().decode([Case].self, from: Data(contentsOf: file))
    }

    static func encoded(_ block: StepBlock) -> [JSONValue] {
        switch block {
        case .text(let text): ["text", .string(text)]
        case .heading(let name): ["heading", .string(name)]
        case .step(let marker, let depth, let text): ["step", .string(marker), .integer(depth), .string(text)]
        case .callout(let label, let text): ["callout", .string(label), .string(text)]
        }
    }

    @Test func splitsLikeTheWebClient() throws {
        let cases = try Self.cases()
        #expect(cases.count > 10)
        for item in cases {
            #expect(StepText.split(item.source).map(Self.encoded) == item.blocks, "\(item.name)")
        }
    }

    @Test(arguments: VisualStyle.allCases) func everyStepAndNoteGetsARow(style: VisualStyle) {
        func height(_ text: String) -> CGFloat {
            NSHostingView(rootView: StepTextView(text).environment(\.rtTheme, style.palette).frame(width: 600)).fittingSize.height
        }
        #expect(height("  \n\t") == 0)
        #expect(height("1) 甲。2) 乙。手测：丙。") > 3 * height("甲。乙。丙。"))
    }
}
