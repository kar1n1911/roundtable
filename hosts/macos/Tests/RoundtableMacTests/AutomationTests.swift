import Foundation
import SwiftUI
import Testing

@testable import RoundtableMac

/// Automatic mode: the switch, the setting, and what the plan commands carry with them.
@MainActor
@Suite(.serialized) struct AutomationTests {
    /// Keeps the two preferences as the engine does, and records every change.
    private actor Engine {
        private(set) var sent: [JSONValue] = []
        private var isEnabled: Bool
        private var isAllowed = false
        private let plan: String

        init(isEnabled: Bool, plan: String) { (self.isEnabled, self.plan) = (isEnabled, plan) }

        func answer(_ method: String, _ params: JSONValue) throws -> String {
            switch method {
            case "control.project_brief": return #"{"ok":true,"result":\#(briefFixture)}"#
            case "control.runs": return #"{"ok":true,"result":{"runs":[]}}"#
            case "studio.command": break
            default: return #"{"ok":true,"result":\#(runFixture)}"#
            }
            if let payload = params["payload"], payload["action"] != "read" { sent.append(payload) }
            if params["payload"]?["action"] == "set_auto_mode" {
                if case .bool(let value) = params["payload"]?["enabled"] { isEnabled = value }
                if case .bool(let value) = params["payload"]?["allow_auto_approve"] { isAllowed = value }
            }
            let snapshot = try JSONEncoder().encode(snapshot())
            return #"{"ok":true,"result":\#(String(decoding: snapshot, as: UTF8.self))}"#
        }

        func snapshot() throws -> RoomSnapshot {
            try Fixtures.snapshot(
                room: "a", plan: plan, automation: #"{"enabled":\#(isEnabled),"allowAutoApprove":\#(isAllowed),"state":"idle"}"#)
        }
    }

    private static func halted(
        _ status: String = "stopped", tasks: String = #"[{"id":"one","state":"integrated"}]"#, hash: String = "abc",
        branch: String = "building", source: String = ""
    ) -> String {
        """
        {"room":"a","version":4,"status":"\(status)","goal":"原想法","specHash":"\(hash)","tasks":\(tasks),
         "automation":{"sourceRunId":"\(source)"},
         "branch":{"name":"roundtable/x","commit":"c","state":"\(branch)","target":"main"},
         "spec":{"goal":"目标","tasks":[{"id":"one","title":"一"},{"id":"two","title":"二"}]}}
        """
    }

    private func makeStore(isEnabled: Bool = false, plan: String = halted()) async throws -> (StudioStore, Engine) {
        let engine = Engine(isEnabled: isEnabled, plan: plan)
        let store = StudioStore(
            supervisor: DaemonSupervisor(port: 1, binary: nil), transport: StubTransport { try await engine.answer($0, $1) })
        store.enter("a")
        store.snapshot = try await engine.snapshot()
        return (store, engine)
    }

    private func view(_ automation: String) throws -> AutomationView {
        AutomationView(try Fixtures.snapshot(automation: automation))
    }

    // MARK: Switch and setting

    @Test func theSwitchChangesOnlyTheRoom() async throws {
        let (store, engine) = try await makeStore()
        try await store.setAutoMode(true)
        #expect(await engine.sent == [.object(["action": "set_auto_mode", "room": "a", "enabled": true])])
        #expect(store.automation.isEnabled && !store.automation.allowsAutoApprove)
        try await store.setAutoMode(false)
        #expect(!store.automation.isEnabled)
    }

    @Test func onlyGivingUpTheApprovalAsksFirst() async throws {
        let (store, engine) = try await makeStore()
        store.requestAutoApprove(true)
        let request = try #require(store.confirmation)
        #expect(request.place == .settings && request.isDestructive && !request.message.isEmpty)
        #expect(await engine.sent.isEmpty && !store.automation.allowsAutoApprove)
        try await request.action()
        #expect(await engine.sent == [.object(["action": "set_auto_mode", "room": "a", "allow_auto_approve": true])])
        #expect(store.automation.allowsAutoApprove && !store.automation.isEnabled)
        store.confirmation = nil
        store.requestAutoApprove(false)
        #expect(store.confirmation == nil)
        for _ in 0..<200 where store.automation.allowsAutoApprove { try await Task.sleep(for: .milliseconds(5)) }
        #expect(!store.automation.allowsAutoApprove)
    }

    // MARK: Commands

    @Test(arguments: [false, true]) func planCommandsCarryTheSwitch(isEnabled: Bool) async throws {
        let (store, engine) = try await makeStore(isEnabled: isEnabled)
        try await store.approve(try #require(store.plan))
        try await store.retryBlockedTasks()
        try await store.rewritePlan()
        let sent = await engine.sent
        #expect(sent.map { $0["action"] } == ["approve", "decide_blocked_task", "revise_draft"])
        #expect(sent.allSatisfy { $0["auto"] == .bool(isEnabled) })
        // Resuming sends the version and hash the engine already knows.
        #expect(sent[0]["version"] == 4 && sent[0]["spec_hash"] == "abc")
    }

    @Test func aPlanFromAResultNamesItsRun() async throws {
        let run: RunSnapshot = try Fixtures.decode(runFixture)
        let (store, engine) = try await makeStore(isEnabled: true)
        try await store.draftPlan(from: run)
        let sent = try #require(await engine.sent.last)
        #expect(sent["action"] == "generate_draft" && sent["source_run_id"] == "sample" && sent["auto"] == true)
    }

    /// The engine keeps the run of the old draft for a revision, and checks that run before it approves.
    @Test(arguments: [("sample", "revise_draft"), ("older", "generate_draft")])
    func aDraftIsRevisedOnlyForItsOwnRun(source: String, action: String) async throws {
        let run: RunSnapshot = try Fixtures.decode(runFixture)
        let (store, engine) = try await makeStore(plan: Self.halted("draft", source: source))
        try await store.draftPlan(from: run)
        #expect(await engine.sent.last?["action"]?.text == action)
    }

    @Test func whichHaltedPlansCanResume() throws {
        func canResume(_ plan: String) throws -> Bool { try #require(PlanView(try Fixtures.snapshot(plan: plan))).canResume }
        #expect(try canResume(Self.halted()))
        // A failed test run before the first task blocks the plan without blocking a task.
        #expect(try canResume(Self.halted("blocked", tasks: "[]")))
        #expect(try !canResume(Self.halted("blocked", tasks: #"[{"id":"one","state":"blocked"}]"#)))
        #expect(try !canResume(Self.halted(hash: "")) && !canResume(Self.halted(branch: "open")))
        // The studio keeps a way back to a plan that stopped halfway.
        let plan = { (branch: String) in PlanView(try Fixtures.snapshot(plan: Self.halted(branch: branch))) }
        #expect(PlanBannerState(plan: try plan("building"), isDrafting: false)?.needsUser == false)
        #expect(PlanBannerState(plan: try plan("merged"), isDrafting: false) == nil)
        for status in ["draft", "running", "failed", "done"] { #expect(try !canResume(Self.halted(status))) }
    }

    // MARK: Reading

    @Test(arguments: ["null", #""on""#, #"{"enabled":1,"draftReview":{"verdict":"MAYBE"},"approval":null,"log":[1]}"#])
    func aBrokenRecordReadsAsOff(automation: String) throws {
        let view = try view(automation)
        #expect(!view.isEnabled && !view.allowsAutoApprove && view.review == nil && view.approval == nil && view.log.isEmpty)
    }

    @Test func theReviewOfTheDraftIsRead() throws {
        let review = try #require(
            try view(
                #"{"draftReview":{"author":"claude","reviewer":"codex","model":"gpt-x","verdict":"OK_WITH_NOTES","notes":"补测试","sensitive":true,"specHash":"abc"}}"#
            ).review)
        #expect(review.verdict == .okWithNotes && review.reviewer == "codex" && review.isSensitive && review.specHash == "abc")
    }

    @Test func progressFitsInOneLine() throws {
        let running = #""state":"running","taskId":"one","attempt":2,"attemptLimit":4,"repairsUsed":3,"repairLimit":8,"callsUsed":12"#
        let repairing = try view("{\(running),\"phase\":\"repairing\"}")
        let reviewing = try view(#"{"state":"planning","phase":"draft_review"}"#)
        let waiting = try view(#"{"state":"awaiting_user","phase":"blocked","callsUsed":2}"#)
        let byUser = try view(#"{"approval":{"by":"user"}}"#)
        let byEngine = try view(#"{"approval":{"by":"auto","reviewer":"codex"}}"#)
        L10n.$override.withValue(.zh) {
            #expect(repairing.statusLine == "自动修复 1/3 · one · 返工 3/8 · 调用 12 次")
            #expect(reviewing.statusLine == "正在独立审稿" && waiting.statusLine == "调用 2 次")
            #expect(byUser.approvalText == "由你批准" && byEngine.approvalText.hasPrefix("自动批准 · codex"))
            #expect(AutomationView.logText("one 第 2 稿 Test") == "one 第 2 稿：测试未通过")
            #expect(AutomationView.logText("codex [OK_WITH_NOTES] 补一个\n测试") == "codex：通过并附建议 · 补一个\n测试")
        }
        #expect(L10n.$override.withValue(.en) { AutomationView.logText("one 第 2 稿 Review") } == "one, attempt 2: Review did not pass")
    }

    @Test func attemptsAndSuggestionsAreRead() throws {
        let tasks = """
            [{"id":"one","state":"blocked","attempt":2,"notes":["命名"],"attempts":[
              {"attempt":1,"state":"failed","kind":"test","error":"npm 测试未通过","calls":1,"elapsedMs":900},
              {"attempt":2,"state":"interrupted","calls":2,"elapsedMs":1800}]},
             {"id":"two","state":"waiting_dependency","attempts":3}]
            """
        let plan = try #require(PlanView(try Fixtures.snapshot(plan: Self.halted("blocked", tasks: tasks))))
        let one = try #require(plan.progress["one"])
        #expect(one.attempts.map(\.calls) == [1, 2] && one.attempts[1].seconds == 1.8 && one.notes == ["命名"])
        #expect(plan.progress["two"]?.attempts.isEmpty == true)
        L10n.$override.withValue(.zh) {
            #expect(one.attempts.map(\.result) == ["测试未通过", "已中断"])
            #expect(plan.progress["two"]?.stateLabel == "等待前置")
        }
        let automation = try view(#"{"repairsUsed":1,"repairLimit":8}"#)
        #expect(L10n.$override.withValue(.zh) { plan.triedText(automation) } == "已尝试 2 稿，本计划返工 1/8 次。")
    }

    @Test func aDraftOnItsWayToApprovalDoesNotWaitForTheUser() throws {
        let plan = Self.halted("draft")
        #expect(RoomStatus(try Fixtures.snapshot(plan: plan, automation: #"{"state":"planning"}"#)) == .drafting)
        #expect(RoomStatus(try Fixtures.snapshot(plan: plan, automation: #"{"state":"awaiting_user"}"#)) == .awaitsApproval)
    }

    @Test func longLogsAreFolded() {
        #expect(Failure("没有交付修改").log.isEmpty)
        let log = (0..<30).map { "line \($0)" }.joined(separator: "\n")
        let failure = Failure("npm 测试未通过\n" + log)
        #expect(failure.summary == "npm 测试未通过" && failure.log == log)
        #expect(L10n.$override.withValue(.en) { failure.localizedSummary } == "The npm tests failed.")
        let line = String(repeating: "x", count: 900)
        #expect(Failure(line).log == line)
    }
}
