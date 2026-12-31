import AppKit
import SwiftUI
import Testing

@testable import RoundtableMac

/// Every page scrolls and takes clicks, also with more content than fits.
@MainActor
@Suite(.serialized) struct PageScrollTests {
    private static let short = CGSize(width: 900, height: 400)

    private func makeStore(targets: Int = 1) throws -> StudioStore {
        let list = (0..<targets).map {
            #"{"id":"t\#($0)","label":"Editor \#($0)","configPath":"/w/config.json","installed":false,"binaryPath":null}"#
        }
        let transport = StubTransport { method, _ in
            switch method {
            case "mcp.targets": #"{"ok":true,"result":{"targets":[\#(list.joined(separator: ","))]}}"#
            case "studio.report":
                #"{"ok":true,"result":{"documents":[{"label":"A","who":"claude","body":"\#(String(repeating: #"结论\n\n"#, count: 80))"}]}}"#
            default: #"{"ok":false,"error":"x"}"#
            }
        }
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil), transport: transport)
        store.room = "main"
        store.snapshot = try Fixtures.snapshot()
        return store
    }

    /// The largest scroll view, checked for a height and for reaching what lies in it.
    @discardableResult
    private func checkScrolling(_ window: NSWindow, overflows: Bool = true) throws -> NSScrollView {
        let scroll = try #require(TestWindow.scrollViews(in: window.contentView).max {
            $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height
        })
        let document = try #require(scroll.documentView)
        #expect(scroll.frame.height > 150 && document.frame.height > 0)
        if overflows { #expect(document.frame.height > scroll.contentView.bounds.height) }
        let visible = scroll.convert(scroll.bounds, to: nil)
        let hit = window.contentView?.superview?.hitTest(CGPoint(x: visible.midX, y: visible.maxY - 60))
        #expect(hit?.isDescendant(of: scroll) == true)
        guard overflows else { return scroll }
        let before = scroll.contentView.bounds.minY
        document.scroll(CGPoint(x: 0, y: 150))
        #expect(scroll.contentView.bounds.minY != before)
        return scroll
    }

    @Test func seats() throws {
        try checkScrolling(TestWindow.open(SeatsSettingsView().environment(try makeStore()), size: Self.short))
    }

    @Test func archive() async throws {
        let store = try makeStore()
        store.history = try Fixtures.decode(
            "[" + (0..<30).map { #"{"round":"r\#($0)","question":"旧题 \#($0)","phases":["summary"],"source":null}"# }
                .joined(separator: ",") + "]")
        let window = TestWindow.open(ArchiveSheet().environment(store), size: CGSize(width: 980, height: 680))
        defer { window.orderOut(nil) }
        for _ in 0..<20 where store.reports.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        TestWindow.settle(window)
        try checkScrolling(window)
        // The second round in the list on the left.
        let list = try #require(TestWindow.scrollViews(in: window.contentView).first { $0.frame.width < 300 })
        #expect(list.documentView!.frame.height > list.frame.height)
        let frame = list.convert(list.bounds, to: nil)
        try TestWindow.click(CGPoint(x: frame.midX, y: frame.maxY - 110), in: window)
        #expect(store.openedRound == "r1")
    }

    @Test(arguments: [SettingsTab.appearance, .engine, .mcp]) func settings(_ tab: SettingsTab) async throws {
        let store = try makeStore(targets: 30)
        store.selectedSettingsTab = tab
        let window = TestWindow.open(SettingsView().environment(store), size: CGSize(width: 760, height: 630))
        try await Task.sleep(for: .milliseconds(100))
        TestWindow.settle(window)
        try checkScrolling(window, overflows: tab == .mcp)
    }

    @Test func studio() throws {
        let store = try makeStore()
        store.controlSnapshot = try Fixtures.decode(runFixture)
        let window = TestWindow.open(ConvergenceWorkspaceView().environment(store), size: Self.short)
        try checkScrolling(window)
    }

    @Test func aWideTableScrollsAndANarrowOneWraps() throws {
        func table(_ columns: Int) throws -> (view: NSScrollView, document: NSView) {
            func row(_ text: String) -> String { "|" + String(repeating: text + "|", count: columns) }
            let source = [row("head"), row("---"), row("一段会换行的较长的文字，说明这一列的内容。")].joined(separator: "\n")
            let window = TestWindow.open(NativeMarkdownView(source: source), size: CGSize(width: 500, height: 400))
            let view = try #require(TestWindow.scrollViews(in: window.contentView).first)
            return (view, try #require(view.documentView))
        }
        let wide = try table(12)
        #expect(wide.document.frame.width >= 1440 && wide.view.frame.width <= 500)
        let narrow = try table(2)
        #expect(narrow.document.frame.width <= 500)
        // Wrapped lines are not cut off.
        for table in [wide, narrow] { #expect(table.view.frame.height >= table.document.frame.height && table.view.frame.height > 60) }
    }
}
