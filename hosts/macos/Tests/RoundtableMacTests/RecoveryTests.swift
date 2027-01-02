import Foundation
import SwiftUI
import Testing

@testable import RoundtableMac

/// The two ways on after work did not pass, each with and without a note.
@MainActor
@Suite(.serialized) struct RecoveryTests {
    private actor Log {
        var calls: [(method: String, params: JSONValue)] = []
        var isFailing = false
        func add(_ method: String, _ params: JSONValue) -> Bool { calls.append((method, params)); return isFailing }
        func last(_ method: String) -> JSONValue? { calls.last { $0.method == method }?.params }
        func fail() { isFailing = true }
    }

    private func makeStore(plan: String = Fixtures.plan(status: "blocked")) throws -> (StudioStore, Log) {
        let log = Log()
        let snapshot = String(
            decoding: try JSONEncoder().encode(Fixtures.snapshot(room: "a", plan: Fixtures.plan(status: "draft"))), as: UTF8.self)
        let transport = StubTransport { method, params in
            if await log.add(method, params) { return #"{"ok":false,"error":"拒绝"}"# }
            switch method {
            case "studio.command": return #"{"ok":true,"result":\#(snapshot)}"#
            case "control.project_brief": return #"{"ok":true,"result":\#(briefFixture)}"#
            case "control.runs": return #"{"ok":true,"result":{"runs":[]}}"#
            default: return #"{"ok":true,"result":\#(runFixture)}"#
            }
        }
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil), transport: transport)
        store.enter("a")
        store.snapshot = try Fixtures.snapshot(room: "a", plan: plan)
        return (store, log)
    }

    private func contested(phase: String = "Completed") throws -> RunSnapshot {
        try Fixtures.decode(
            runFixture
                .replacingOccurrences(of: #""verdict":"OK","critique":"Correct""#, with: #""verdict":"DISPUTE","critique":"No""#)
                .replacingOccurrences(of: #""phase":"Completed","observedGeneration""#, with: #""phase":"\#(phase)","observedGeneration""#))
    }

    @Test(arguments: ["", "保留接口"]) func fixesOnlyTheBlockedTasks(note: String) async throws {
        let (store, log) = try makeStore()
        store.draft.blockedNote = " \(note) "
        try await store.retryBlockedTasks()
        let payload = await log.last("studio.command")?["payload"]
        #expect(payload == .object([
            "action": "decide_blocked_task", "room": "a", "task_id": "*", "choice": "retry", "note": .string(note),
            "auto": false,
        ]))
        #expect(store.draft.blockedNote.trimmed.isEmpty)
    }

    @Test(arguments: ["blocked", "failed", "stopped"], ["", "换个思路"])
    func rewritesThePlan(status: String, note: String) async throws {
        let failed = #"{"room":"a","version":1,"status":"failed","goal":"原想法","error":"格式不对"}"#
        let (store, log) = try makeStore(plan: status == "failed" ? failed : Fixtures.plan(status: status))
        #expect(store.plan?.needsRecovery == true)
        store.draft.blockedNote = note
        try await store.rewritePlan()
        let payload = await log.last("studio.command")?["payload"]
        #expect(payload == .object([
            "action": "revise_draft", "room": "a", "repo": "/w/app", "change": .string(note), "auto": false,
        ]))
        #expect(store.draft.blockedNote.isEmpty)
    }

    @Test func aWaitingDraftStillNeedsWords() async throws {
        let (store, log) = try makeStore(plan: Fixtures.plan(status: "draft"))
        #expect(store.plan?.needsRecovery == false)
        await #expect(throws: UserError.self) { try await store.reviseDraft() }
        #expect(await log.calls.isEmpty)
    }

    @Test func aRefusedNoteStaysInItsRoom() async throws {
        let (store, log) = try makeStore()
        store.draft.blockedNote = "保留接口"
        await log.fail()
        await #expect(throws: (any Error).self) { try await store.retryBlockedTasks() }
        #expect(store.draft.blockedNote == "保留接口")
        store.enter("b")
        #expect(store.draft.blockedNote.isEmpty)
        store.enter("a")
        #expect(store.draft.blockedNote == "保留接口")
    }

    @Test func onlyATaskNothingNeedsCanBeDropped() throws {
        let tasks = { (status: String) in
            """
            {"version":1,"status":"\(status)","tasks":[{"id":"a","state":"blocked","error":"测试失败","awaitingDecision":true},
              {"id":"b","state":"blocked","awaitingDecision":true}],
             "spec":{"tasks":[{"id":"a","title":"A","deps":[]},{"id":"b","title":"B","deps":[]},{"id":"c","title":"C","deps":["a"]}]}}
            """
        }
        let plan = try #require(PlanView(try Fixtures.snapshot(plan: tasks("blocked"))))
        #expect(plan.blockedTasks == ["a", "b"] && plan.blockedReason == "测试失败")
        #expect(!plan.canDrop("a") && plan.canDrop("b") && !plan.canDrop("c"))
        let stopped = try #require(PlanView(try Fixtures.snapshot(plan: tasks("stopped"))))
        // Turning automatic mode off can stop a plan that already has a blocked task.
        #expect(stopped.blockedTasks == ["a", "b"] && stopped.canDrop("b"))
        let running = try #require(PlanView(try Fixtures.snapshot(plan: tasks("running"))))
        #expect(running.blockedTasks.isEmpty && !running.canDrop("b"))
    }

    @Test(arguments: [RecoveryScope.unpassed, .charter], ["", "用 p95"])
    func recoversARun(scope: RecoveryScope, note: String) async throws {
        let (store, log) = try makeStore()
        let run = try contested()
        let key = run.recoveryTarget(scope).draftKey
        store.draft.stageTexts[key] = note
        try await store.recover(run, scope)
        let target: (kind: String, id: String) = scope == .unpassed ? ("unpassed", "work_items") : ("charter", "goal")
        #expect(await log.last("control.revise_stage") == .object([
            "room": "a", "runId": "sample", "targetKind": .string(target.kind), "targetId": .string(target.id),
            "instruction": .string(note),
        ]))
        #expect(store.draft.stageTexts[key] ?? "" == "")
    }

    @Test func aChangeOfOneStageStillNeedsWords() async throws {
        let (store, log) = try makeStore()
        let stage = try #require(try contested().target(.charter))
        await #expect(throws: UserError.self) { try await store.submitControl(.revise(stage)) }
        #expect(await log.calls.isEmpty)
    }

    @Test func whichRunsNeedRecovery() throws {
        let passed: RunSnapshot = try Fixtures.decode(runFixture)
        #expect(passed.unpassed.isEmpty && !passed.needsRecovery)
        #expect(try contested().unpassed == ["wi-2"] && contested().needsRecovery)
        #expect(try contested(phase: "Failed").needsRecovery)
        let open: RunSnapshot = try Fixtures.decode(
            runFixture.replacingOccurrences(of: #""phase":"Integrated","claimedBy":"claude""#, with: #""phase":"Open","claimedBy":"claude""#))
        #expect(open.unpassed == ["wi-1"])
    }

    @Test(arguments: [
        ("unpassed:work_items", "未通过项", "Unpassed items"), ("charter:goal", "整套方案", "Entire scheme"),
        ("work_item:wi-2", "work_item:wi-2", "work_item:wi-2"),
    ]) func revisedTitles(target: String, chinese: String, english: String) throws {
        let run: RunSnapshot = try Fixtures.decode(
            runFixture.replacingOccurrences(of: #""runId":"sample","#, with: #""runId":"sample","revisedTarget":"\#(target)","#))
        #expect(L10n.$override.withValue(.zh) { run.revisedTitle } == chinese)
        #expect(L10n.$override.withValue(.en) { run.revisedTitle } == english)
    }
}
