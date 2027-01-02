import AppKit
import SwiftUI
import Testing

@testable import RoundtableMac

/// Work that waits for quota: reading it, the texts, the commands and the pages.
@MainActor
@Suite(.serialized) struct QuotaTests {
    private actor Calls {
        private(set) var all: [(method: String, params: JSONValue)] = []
        func add(_ method: String, _ params: JSONValue) { all.append((method, params)) }
        func params(of method: String) -> [JSONValue] { all.filter { $0.method == method }.map(\.params) }
    }

    private static let noon = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: .now)!
    private static let reset = Int(noon.timeIntervalSince1970 * 1000)

    private func wait(
        _ kind: String = "plan", state: String = "waiting", target: String = "3", stage: String = "implementing",
        reset: Int? = reset, resume: Int? = reset + 60_000, billing: Bool = false, kept: String = "", reason: String = ""
    ) throws -> QuotaWait {
        try #require(QuotaWait(Fixtures.decode(json(kind, state, target, stage, reset, resume, billing, kept, reason))))
    }

    private func json(
        _ kind: String = "plan", _ state: String = "waiting", _ target: String = "3", _ stage: String = "implementing",
        _ reset: Int? = reset, _ resume: Int? = reset + 60_000, _ billing: Bool = false, _ kept: String = "",
        _ reason: String = ""
    ) -> String {
        """
        {"id":"w-\(kind)","room":"a","kind":"\(kind)","target":"\(target)","stage":"\(stage)","taskId":"one","who":"codex",
         "quotaKey":"codex/*","window":"five_hour","resetAtMs":\(reset.map(String.init) ?? "null"),"source":"header",
         "billing":\(billing),"resumeAtMs":\(resume.map(String.init) ?? "null"),"state":"\(state)","reason":"\(reason)",
         "kept":[\(kept)],"waits":1,"firstWaitMs":1}
        """
    }

    private func snapshot(
        _ waits: [String], plan: String? = nil, study: String? = nil, autoResume: Bool? = true
    ) throws -> RoomSnapshot {
        var snapshot = try Fixtures.snapshot(room: "a", study: study, plan: plan)
        snapshot.metadata["quotaWaits"] = try Fixtures.decode("[\(waits.joined(separator: ","))]")
        snapshot.metadata["autoResumeQuota"] = autoResume.map(JSONValue.bool)
        return snapshot
    }

    private func run(waiting: Bool) throws -> RunSnapshot {
        var run: RunSnapshot = try Fixtures.decode(runFixture)
        if waiting { run.waiting = RunWaiting(waitId: "w-converge", who: "codex", stage: "work", since: "", resetAtMs: nil) }
        return run
    }

    private func makeStore(_ snapshot: RoomSnapshot, run: RunSnapshot? = nil) throws -> (StudioStore, Calls) {
        let calls = Calls()
        let answer = String(decoding: try JSONEncoder().encode(snapshot), as: UTF8.self)
        let current = try run.map { String(decoding: try JSONEncoder().encode($0), as: UTF8.self) } ?? runFixture
        let store = StudioStore(
            supervisor: DaemonSupervisor(port: 1, binary: nil),
            transport: StubTransport { method, params in
                await calls.add(method, params)
                let result = switch method {
                case "control.project_brief": briefFixture
                case "control.runs": #"{"runs":[]}"#
                case let name where name.hasPrefix("control."): current
                case "quota.status", "quota.set_auto_resume":
                    """
                    {"autoResumeQuota":false,"accounts":[{"key":"agy/gemini","provider":"agy","window":"unknown",
                     "resetAtMs":null,"source":"unknown","billing":false,"sleepUntilMs":1,"strikes":2}]}
                    """
                default: answer
                }
                return #"{"ok":true,"result":\#(result)}"#
            })
        store.enter("a")
        store.snapshot = snapshot
        store.controlSnapshot = run
        return (store, calls)
    }

    // MARK: Protocol

    @Test func recordsAreReadLeniently() throws {
        #expect(try Fixtures.snapshot().quotaWaits.isEmpty)
        #expect(try Fixtures.snapshot().autoResumeQuota == nil)
        #expect(try snapshot([#"{"id":"x","kind":"other"}"#, "null", #"{"kind":"plan"}"#]).quotaWaits.isEmpty)
        let sparse = try #require(try snapshot([#"{"id":"x","kind":"draft","state":"later"}"#]).quotaWaits.first)
        #expect(sparse.state == .needsUser && sparse.resetAtMs == nil && sparse.kept.isEmpty)
        let full = try wait(kept: #""draft""#)
        #expect(full.resumeAtMs == Self.reset + 60_000 && full.taskID == "one" && full.kept == ["draft"])
    }

    @Test func runsCarryTheirWait() throws {
        let plain: RunSnapshot = try Fixtures.decode(runFixture)
        #expect(plain.waiting == nil && plain.delivery.status.absentSeats == nil)
        let text = runFixture.replacing(#""runId":"sample""#, with: #""runId":"sample","waiting":{"waitId":"w","who":"codex","stage":"work","since":"","resetAtMs":5}"#)
            .replacing(#""unifyFormat":"Markdown"},"status":{"#, with: #""unifyFormat":"Markdown"},"status":{"absentSeats":["agy"],"#)
        let waiting: RunSnapshot = try Fixtures.decode(text)
        #expect(waiting.waiting?.resetAtMs == 5 && waiting.delivery.status.absentSeats == ["agy"])
        let summary: RunSummary = try Fixtures.decode(
            #"{"runId":"r","title":"缓存","phase":"ExecutingWork","startedAt":"","waiting":{"waitId":"w","who":"codex","stage":"work","since":"","resetAtMs":null}}"#)
        #expect(!summary.isActive)
        #expect(L10n.$override.withValue(.zh) { summary.menuTitle } == "缓存 · 等待额度")
        #expect(L10n.$override.withValue(.zh) { controlLabel("CoolingDown") } == "冷却中")
    }

    @Test func aWaitBelongsToTheWorkItNames() throws {
        let room = try snapshot([json(), json("study", "waiting", "round"), json("converge", "waiting", "sample")])
        let plan = { (status: String) in PlanView(try Fixtures.snapshot(plan: Fixtures.plan(status: status))) }
        #expect(room.wait(for: try plan("stopped"))?.id == "w-plan")
        for status in ["running", "planning", "done", "draft"] { #expect(room.wait(for: try plan(status)) == nil) }
        #expect(try snapshot([json("plan", "waiting", "4")]).wait(for: plan("stopped")) == nil)
        #expect(try snapshot([json("draft", "waiting", "4")]).wait(for: plan("done"))?.kind == .draft)
        #expect(room.wait(for: try run(waiting: true))?.id == "w-converge")
        #expect(room.wait(for: try run(waiting: false)) == nil)
    }

    // MARK: Texts

    @Test func theLineSaysWhenWorkGoesOn() throws {
        let hourBefore = Self.noon.addingTimeInterval(-3600)
        func line(_ wait: QuotaWait, _ auto: Bool? = true, _ language: ResolvedLanguage = .zh) -> String {
            L10n.$override.withValue(language) { wait.line(autoResume: auto, now: hourBefore) }
        }
        #expect(line(try wait()) == "约 12:01 自动继续。")
        #expect(line(try wait(), true, .en) == "Resumes automatically around 12:01.")
        #expect(line(try wait(reset: nil)) == "没有给出重置时间，约 12:01 再试一次。")
        #expect(line(try wait(resume: nil), false) == "自动继续已关闭。约 12:00 恢复，届时需要你点击继续。")
        #expect(line(try wait(reset: nil, resume: nil)) == "没有给出重置时间，需要你点击继续。")
        #expect(line(try wait(reset: 1, resume: nil)) == "额度应已恢复，点击继续即可。")
        #expect(line(try wait(state: "needs_user")) == "需要你决定如何继续。")
        #expect(line(try wait(state: "needs_user", reason: "计划已变化，没有继续"), true, .en) == "The plan has changed, so the work did not resume")
        #expect(line(try wait(state: "resuming")) == "从保留的进度接着做。")
        let tomorrow = Self.reset + 86_400_000
        #expect(L10n.$override.withValue(.zh) { Labels.time(tomorrow, now: Self.noon) }.contains("月"))
    }

    @Test func titlesKeptPartsAndReplacing() throws {
        let (plain, billing) = (try wait(), try wait(billing: true))
        let (partial, unknown) = (try wait(kept: #""task_partial","later","contract""#), try wait(kept: #""later""#))
        let reviewing = try wait(stage: "reviewing")
        L10n.$override.withValue(.zh) {
            #expect(plain.title == "codex 额度已用完")
            #expect(billing.title == "codex 余额不足")
            #expect(partial.keptText == "已保留：子任务 one 的部分修改、共同约定")
            #expect(unknown.keptText.isEmpty)
            #expect(plain.replaceText("agy") == "由 agy 接手 codex 未完成的步骤并立即继续？子任务 one 会从头实现，已有的修改不保留。")
            #expect(reviewing.replaceText("agy") == "由 agy 接手 codex 未完成的步骤并立即继续？")
        }
    }

    @Test func engineReasonsAreTranslated() {
        let english = { (text: String) in L10n.$override.withValue(.en) { Labels.diagnostic(text) } }
        #expect(english("额度不足，约 1 月 3 日 09:30 恢复") == "Out of quota, back around 1/3 09:30")
        #expect(english("codex 额度不足，等待审稿") == "codex is out of quota. The review waits")
        #expect(english("api 第 2 稿等待额度") == "api, attempt 2: waiting for quota")
        #expect(english("统一交付已完成，曾因额度不足缺席：agy、codex") == "The unified result is ready. Absent for lack of quota: agy, codex")
        #expect(english("没见过的原因") == "没见过的原因")
    }

    // MARK: States

    @Test func aWaitingRoomIsNotBusy() throws {
        let study = Fixtures.study.replacing(#""room":"main""#, with: #""room":"a""#)
        let waiting = try snapshot([json("study", "waiting", "0a1b2c3d-0000")], study: study)
        #expect(RoomStatus(waiting) == .waiting && !RoomStatus.waiting.isWorking)
        #expect(RoomStatus(try snapshot([json("study", "needs_user", "0a1b2c3d-0000")], study: study)) == .blocked)
        #expect(RoomStatus(try snapshot([], study: study)) == .studying)
        let (store, _) = try makeStore(waiting)
        #expect(!store.isRoomBusy && store.hasArchive && store.studyWait != nil)
        let stopped = Fixtures.plan(status: "stopped"), blocked = Fixtures.plan(status: "blocked")
        #expect(RoomStatus(try snapshot([json()], plan: stopped)) == .waiting)
        #expect(RoomStatus(try snapshot([json()], plan: blocked)) == .blocked)
    }

    @Test func theBannerStaysNeutralWhileWaiting() throws {
        let stopped = PlanView(try Fixtures.snapshot(plan: Fixtures.plan(status: "stopped")))
        let blocked = PlanView(try Fixtures.snapshot(plan: Fixtures.plan(status: "blocked")))
        let (waiting, halted) = (try wait(), try wait(state: "needs_user"))
        func banner(_ plan: PlanView?, _ wait: QuotaWait) -> PlanBannerState? {
            L10n.$override.withValue(.zh) { PlanBannerState(plan: plan, isDrafting: false, wait: wait) }
        }
        let calm = try #require(banner(stopped, waiting))
        #expect(calm.status == "等待额度" && !calm.needsUser && !calm.isWorking)
        let urgent = try #require(banner(stopped, halted))
        #expect(urgent.status == "需处理" && urgent.needsUser)
        #expect(banner(blocked, waiting)?.needsUser == true)
    }

    @Test func accountsNameTheirProviderAndPool() async throws {
        let (store, calls) = try makeStore(snapshot([]))
        await store.loadQuotaStatus()
        let account = try #require(store.restingAccounts.first)
        #expect(account.belongs(to: "agy") && !account.belongs(to: "claude"))
        #expect(L10n.$override.withValue(.zh) { account.label }.hasPrefix("Gemini 模型 · 额度冷却中 · 约 "))
        try await store.setAutoResume(false)
        #expect(await calls.params(of: "quota.set_auto_resume") == [.object(["enabled": false])])
    }

    // MARK: Decisions

    @Test func decisionsNameTheWait() async throws {
        let (store, calls) = try makeStore(snapshot([json()], plan: Fixtures.plan(status: "stopped")))
        let wait = try #require(store.planWait)
        try await store.resume(wait)
        try await store.stopWaiting(wait)
        store.requestReplacement(wait, by: "claude")
        #expect(await calls.params(of: "quota.replace").isEmpty)
        try await store.confirmation?.action()
        #expect(await calls.params(of: "quota.resume") == [.object(["room": "a", "waitId": "w-plan"])])
        #expect(await calls.params(of: "quota.stop") == [.object(["room": "a", "waitId": "w-plan"])])
        #expect(await calls.params(of: "quota.replace") == [.object(["room": "a", "waitId": "w-plan", "member": "claude"])])
    }

    @Test func participantsCannotTakeOver() throws {
        let (store, _) = try makeStore(snapshot([]), run: run(waiting: true))
        #expect(store.replacements(for: try wait()).map(\.id) == ["claude"])
        // `claude` takes part in the run already, and no provider is connected.
        #expect(store.replacements(for: try wait("converge")).isEmpty)
    }

    @Test func aNewRunAsksBeforeItEndsTheWaitingOne() async throws {
        let (store, calls) = try makeStore(snapshot([json("converge", "waiting", "sample")]), run: run(waiting: true))
        #expect(!store.controlRunning && store.hasWaitingRun)
        try await store.submitControl(.start, text: "新目标")
        #expect(await calls.params(of: "control.start").isEmpty)
        try await store.confirmation?.action()
        #expect(await calls.params(of: "control.start").count == 1)
        store.confirmation = nil
        try await store.submitControl(.stop)
        #expect(store.confirmation == nil)
        #expect(await calls.params(of: "control.cancel").count == 1)
    }

    @Test func aNewDraftAsksBeforeItEndsTheWaitingPlan() async throws {
        let (store, calls) = try makeStore(snapshot([json()], plan: Fixtures.plan(status: "stopped")))
        try await store.draftPlan(from: run(waiting: false))
        #expect(store.confirmation?.isDestructive == true && store.workspace == .convergence)
        #expect(await calls.all.isEmpty)
    }

    // MARK: Pages

    @Test func theCardTakesClicks() async throws {
        let (store, calls) = try makeStore(snapshot([json()], plan: Fixtures.plan(status: "stopped")))
        let wait = try #require(store.planWait)
        let window = TestWindow.open(PageLayout { QuotaWaitCard(wait: wait) }.environment(store))
        defer { window.orderOut(nil) }
        // The first thing that takes a click at the left edge of the card is the button to go on.
        for y in stride(from: TestWindow.size.height - 30, to: TestWindow.size.height - 260, by: -12) {
            try TestWindow.click(CGPoint(x: 60, y: y), in: window)
            try await Task.sleep(for: .milliseconds(20))
            if await !calls.all.isEmpty { break }
        }
        #expect(await calls.all.first?.method == "quota.resume")
    }

    @Test func aWaitingPlanStillScrolls() throws {
        var room = try Fixtures.snapshot(plan: Fixtures.widePlan(tasks: 16).replacing(#""status":"draft""#, with: #""status":"stopped""#))
        room.metadata["quotaWaits"] = try Fixtures.decode("[\(json("plan", "waiting", "1"))]")
        let (store, _) = try makeStore(room)
        store.room = "main"
        let window = TestWindow.open(PlanWorkspaceView(snapshot: room).environment(store))
        let outer = try #require(TestWindow.scrollViews(in: window.contentView).first)
        #expect(store.planWait != nil)
        #expect((outer.documentView?.frame.height ?? 0) > outer.contentView.bounds.height)
    }
}
