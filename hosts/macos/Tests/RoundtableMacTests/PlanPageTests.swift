import AppKit
import SwiftUI
import Testing

@testable import RoundtableMac

/// The code plan in real AppKit windows, which are never visible.
@MainActor
@Suite(.serialized) struct PlanPageTests {
    private static let size = TestWindow.size

    private final class Clicks { var count = 0 }

    private func checkPage(_ page: some View, _ clicks: Clicks) throws {
        let window = TestWindow.open(page)
        let scrolls = TestWindow.scrollViews(in: window.contentView)
        try #require(scrolls.count == 2)
        let (outer, inner) = (scrolls[0], scrolls[1])
        #expect(outer.frame.height > 400)
        let document = try #require(outer.documentView)
        #expect(inner.frame.height > 30 && inner.isDescendant(of: document))
        #expect(document.frame.height > outer.contentView.bounds.height)

        // 40 points below the top of the page is the button, 100 points below it is the wide row.
        let content = try #require(window.contentView)
        func hit(_ x: CGFloat, _ y: CGFloat) -> NSView? {
            content.superview?.hitTest(CGPoint(x: x, y: Self.size.height - y))
        }
        #expect(hit(60, 40)?.isDescendant(of: document) == true)
        #expect(hit(60, 100)?.isDescendant(of: inner) == true)
        defer { window.orderOut(nil) }
        try TestWindow.click(CGPoint(x: 60, y: Self.size.height - 40), in: window)
        #expect(clicks.count == 1)
    }

    @ViewBuilder private func content(_ clicks: Clicks) -> some View {
        Button { clicks.count += 1 } label: { Color.red.frame(width: 200, height: 40) }.buttonStyle(.plain)
        ScrollView(.horizontal) { Color.blue.frame(width: 3000, height: 50) }
        ForEach(0..<40, id: \.self) { Text("Row \($0)") }
    }

    @Test func aPageWithoutFooterScrollsAndTakesClicks() throws {
        let clicks = Clicks()
        try checkPage(PageLayout { content(clicks) }, clicks)
    }

    @Test func aPageWithFooterScrollsAndTakesClicks() throws {
        let clicks = Clicks()
        try checkPage(PageLayout { content(clicks) } footer: { Text("Footer").frame(height: 60) }, clicks)
    }

    // MARK: Code plan

    private func planPage(_ tasks: Int = 16) throws -> some View {
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil))
        let snapshot = try Fixtures.snapshot(plan: Fixtures.widePlan(tasks: tasks))
        store.snapshot = snapshot
        store.workspace = .plan
        return PlanWorkspaceView(snapshot: snapshot).environment(store)
    }

    /// Half a second allows for busy machines. On a quiet one a step takes about 15 milliseconds.
    @Test func aPlanOfSixteenTasksResizesSmoothly() throws {
        let window = TestWindow.open(try planPage())
        let steps = stride(from: 700.0, through: 1100, by: 50).map { width in
            ContinuousClock().measure {
                window.setContentSize(CGSize(width: width, height: 640))
                window.contentView?.layoutSubtreeIfNeeded()
            }
        }
        #expect(steps.sorted()[4] < .milliseconds(500))
    }

    @Test func thePlanScrollsAndItsGraphScrollsSideways() throws {
        let window = TestWindow.open(try planPage())
        let scrolls = TestWindow.scrollViews(in: window.contentView)
        let graph = try #require(scrolls.first { ($0.documentView?.frame.width ?? 0) > 1900 })
        #expect(scrolls[0].frame.height > 400 && scrolls[0].documentView!.frame.height > 2000)
        #expect(graph.isDescendant(of: scrolls[0]) && graph.hasHorizontalScroller && graph.frame.width < 900)
    }

    @Test func choosingANodeScrollsToItsCard() throws {
        let window = TestWindow.open(try planPage())
        defer { window.orderOut(nil) }
        let scrolls = TestWindow.scrollViews(in: window.contentView)
        let graph = try #require(scrolls.first { ($0.documentView?.frame.width ?? 0) > 1900 })
        let frame = graph.convert(graph.bounds, to: nil)
        // The first task of the third column, behind 12 points of padding.
        try TestWindow.click(CGPoint(x: frame.minX + 12 + 2 * 252 + 90, y: frame.maxY - 12 - 29), in: window)
        for _ in 0..<50 where scrolls[0].contentView.bounds.minY < 1000 { TestWindow.settle(window) }
        #expect(scrolls[0].contentView.bounds.minY > 1000)
    }

    @Test func aLongDiffStaysLight() throws {
        let body = (0..<1000).map { "+let value\($0) = 1" }.joined(separator: "\n")
        let diff = PlanDiff(branch: "b", patch: """
            diff --git a/a.swift b/a.swift
            --- a/a.swift
            +++ b/a.swift
            @@ -0,0 +1,1000 @@
            \(body)
            """, files: [])
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil))
        let window = TestWindow.open(PageLayout { NativeDiffViewer(diff: diff, project: nil) }.environment(store))
        func count(_ view: NSView) -> Int { 1 + view.subviews.map(count).reduce(0, +) }
        // Selectable lines took more than a thousand views.
        #expect(count(try #require(window.contentView)) < 200)
    }

    // MARK: Rules

    @Test func narrowProposalsMeasureNothingAgain() {
        let sizes = [CGSize(width: 60, height: 20), CGSize(width: 30, height: 10), CGSize(width: 200, height: 20)]
        var measured: [Int] = []
        func rows(_ width: CGFloat) -> FlowRows {
            measured = []
            return FlowRows(sizes, width: width, spacing: 5) { measured.append($0); return CGSize(width: width, height: 20) }
        }
        #expect(rows(0).size == CGSize(width: 0, height: 60) && measured.isEmpty)
        #expect(rows(100).rows.map { $0.items.map(\.index) } == [[0, 1], [2]] && measured == [2])
        #expect(rows(.infinity).size == CGSize(width: 300, height: 20) && measured.isEmpty)
    }

    @Test func buttonsJumpBetweenColumns() {
        let layout = TaskGraphLayout((0..<4).map { Fixtures.task("\($0)", after: $0 == 0 ? [] : ["\($0 - 1)"]) })
        // Columns begin at 0, 252, 504 and 756. The graph is 944 wide.
        func jumps(_ x: CGFloat) -> [Int?] {
            let jumps = layout.jumps(from: CGRect(x: x, y: 0, width: 400, height: 60))
            return [jumps.previous, jumps.next]
        }
        #expect(layout.columnCount == 4 && layout.size.width == 944)
        // The padding before the first column.
        #expect(jumps(-12) == [nil, 1])
        #expect(jumps(252) == [0, 2])
        #expect(jumps(300) == [1, 2])
        #expect(jumps(544) == [2, nil])
    }

    @Test func everyAppHasASymbol() {
        for app in ProjectApp.allCases {
            #expect(NSImage(systemSymbolName: app.symbol, accessibilityDescription: nil) != nil, "\(app)")
        }
        #expect(ProjectApp.installed.contains(.finder) && !ProjectApp.fileEditors.contains(.finder))
    }
}
