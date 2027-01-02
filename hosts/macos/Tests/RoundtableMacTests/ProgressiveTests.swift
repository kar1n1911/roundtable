import AppKit
import SwiftUI
import Testing

@testable import RoundtableMac

/// A plan of the size that made the page slow: 23 tasks, 21 of them done, and a goal of 14000 characters.
@MainActor
@Suite(.serialized) struct ProgressiveTests {
    private static let goal = (1...99).map { number in
        "\(number)) " + String(repeating: "整理网络接口的绑定与路由，保持现有配置可以读取，出错时说明原因。", count: 5)
    }.joined()

    private func page(_ reveal: CardReveal, finished: Int = 21) throws -> some View {
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil))
        let snapshot = try Fixtures.snapshot(plan: Fixtures.widePlan(tasks: 23, finished: finished))
        store.snapshot = snapshot
        let plan = try #require(PlanView(snapshot))
        return ScrollViewReader { proxy in
            PageLayout {
                ForEach(0..<20, id: \.self) { Text("Above \($0)") }
                PlanTasksView(plan: plan, reveal: reveal, page: proxy)
            }
        }
        .environment(store)
    }

    /// Where the card is once its corrections are over.
    private func settledPlace(_ reveal: CardReveal, in window: NSWindow) throws -> CardReveal.Place {
        let end = ContinuousClock.now + CardReveal.duration
        while ContinuousClock.now < end { TestWindow.settle(window) }
        #expect(reveal.corrections <= CardReveal.maxCorrections)
        return try #require(reveal.target.flatMap { reveal.places[$0.id] })
    }

    private func isInView(_ place: CardReveal.Place) -> Bool {
        place.minY > -2 && place.minY < place.viewport && (place.height > place.viewport || place.minY + place.height < place.viewport + 2)
    }

    @Test func everyCardCanBeReachedAndLeftAgain() throws {
        for finished in [0, 21] {
            let reveal = CardReveal()
            let window = TestWindow.open(try page(reveal, finished: finished))
            let scroll = try #require(TestWindow.scrollViews(in: window.contentView).first)
            for id in ["t22", "t0", "t21", "t11", "t22", "t0"] {
                reveal.show(id)
                let place = try settledPlace(reveal, in: window)
                let (visible, page) = (scroll.contentView.bounds, try #require(scroll.documentView).frame.height)
                #expect(isInView(place), "\(finished) finished, \(id): \(place), at \(visible.minY)")
                // The page itself has to agree with what the card reports.
                if id == "t22" { #expect(visible.maxY > page - 200, "\(finished): \(visible) of \(page)") }
                if id == "t0" { #expect(visible.minY < 1200, "\(finished): \(visible) of \(page)") }
            }
        }
    }

    @Test func aFinishedCardOpensWhenItIsShown() throws {
        let reveal = CardReveal()
        let window = TestWindow.open(try page(reveal))
        reveal.show("t3")
        let open = try settledPlace(reveal, in: window)
        // Folded, a card has little more than its title.
        #expect(open.height > 250)
    }

    @Test func onlyTheLastChoiceCounts() throws {
        let reveal = CardReveal()
        let window = TestWindow.open(try page(reveal))
        for id in ["t22", "t5", "t15", "t2"] { reveal.show(id) }
        let place = try settledPlace(reveal, in: window)
        #expect(isInView(place), "\(place)")
        #expect(reveal.target == .init(id: "t2", sequence: 4))
        let far = CardReveal.Place(minY: 900, height: 100, viewport: 600)
        #expect(reveal.correction(for: "t22", at: far) == nil)
    }

    @Test func correctionsEnd() {
        let reveal = CardReveal()
        let far = CardReveal.Place(minY: 900, height: 100, viewport: 600)
        #expect(reveal.correction(for: "a", at: far) == nil)
        reveal.show("a")
        #expect(reveal.correction(for: "a", at: .init(minY: 250, height: 100, viewport: 600)) == nil)
        #expect(reveal.correction(for: "a", at: .init(minY: 40, height: 900, viewport: 600)) == .top)
        #expect(reveal.correction(for: "a", at: far) == .center)
        #expect(reveal.correction(for: "a", at: far) == nil)
        reveal.show("a")
        #expect(reveal.correction(for: "a", at: far, now: .now + .seconds(1)) == nil)
        #expect(reveal.correction(for: "a", at: far) == .center)
    }

    @Test func finishedTasksStartFolded() throws {
        func height(_ finished: Int) throws -> CGFloat {
            let window = TestWindow.open(try page(CardReveal(), finished: finished))
            return try #require(TestWindow.scrollViews(in: window.contentView).first?.documentView).frame.height
        }
        let (folded, open) = (try height(21), try height(0))
        #expect(folded < open / 2)
    }

    // MARK: Long texts

    @Test func longTextsStartWithTheirBeginning() {
        #expect(Self.goal.count > 14000)
        let blocks = StepText.split(Self.goal)
        #expect(blocks.count == 99 && StepPreview.isLong(blocks))
        #expect(StepPreview.beginning(of: blocks).count == 8)
        let prose = String(repeating: "长", count: 1201)
        #expect(StepPreview.beginning(of: [.text(prose)]) == [.text(String(prose.dropLast()) + "…")])
        #expect(!StepPreview.isLong([.text(String(prose.dropLast()))]))
    }

    @Test func aLongGoalIsShortOnThePage() throws {
        func height(_ view: some View) -> CGFloat {
            NSHostingView(rootView: view.frame(width: 800)).fittingSize.height
        }
        #expect(height(PlanGoalView(goal: Self.goal)) < height(StepTextView(Self.goal)) / 6)
    }

    @Test func stepsAreSplitOnce() {
        for index in 0..<(StepText.cacheLimit + 20) {
            let text = "1) 甲\(index)。2) 乙。"
            #expect(StepText.cached(text) == StepText.split(text))
        }
        #expect(StepText.cacheCount == StepText.cacheLimit)
    }

    @Test func aLongDocumentIsLaidOutInParts() {
        func views(_ blocks: Int) -> Int {
            let source = (0..<blocks).map { "```\nlet value = \($0)\n```" }.joined(separator: "\n\n")
            let window = TestWindow.open(PageLayout { NativeMarkdownView(source: source) })
            return TestWindow.scrollViews(in: window.contentView).count
        }
        // Each block of code has a scroll view of its own, next to the one of the page.
        #expect(views(40) == 41)
        #expect(views(500) < 60)
    }

    @Test func newEngineErrorsAreTranslated() {
        for error in ["交付分支已变化", "交付分支正被其他工作树使用", "无法保留原工作树", "交付工作树多次被改动，已停止", "复核者改动了项目副本", "提交内容与固定稿不符"] {
            let english = L10n.$override.withValue(.en) { Labels.diagnostic(error) }
            #expect(english != error)
        }
    }
}
