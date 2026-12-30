import Foundation
import Testing

@testable import RoundtableMac

/// The simplified studio: one list, one page to read, one input.
@MainActor
@Suite struct StudioTests {
    private actor Log {
        var calls: [(method: String, params: JSONValue)] = []
        func add(_ method: String, _ params: JSONValue) { calls.append((method, params)) }
        func last(_ method: String) -> JSONValue? { calls.last { $0.method == method }?.params }
    }

    private func run(phase: String = "Completed", id: String = "sample") throws -> RunSnapshot {
        let isRunning = phase != "Completed"
        let json = runFixture
            .replacingOccurrences(of: "\"phase\":\"Completed\",\"observedGeneration\"", with: "\"phase\":\"\(phase)\",\"observedGeneration\"")
            .replacingOccurrences(of: "\"running\":false", with: "\"running\":\(isRunning)")
            .replacingOccurrences(of: "\"runId\":\"sample\"", with: "\"runId\":\"\(id)\"")
        return try Fixtures.decode(json)
    }

    private func makeStore() -> (StudioStore, Log) {
        let log = Log()
        let transport = StubTransport { method, params in
            await log.add(method, params)
            switch method {
            case "control.project_brief": return #"{"ok":true,"result":\#(briefFixture)}"#
            case "control.runs": return #"{"ok":true,"result":{"runs":[]}}"#
            default: return #"{"ok":true,"result":\#(runFixture)}"#
            }
        }
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil), transport: transport)
        store.enter("a")
        return (store, log)
    }

    @Test func aFinishedRunOpensForReading() throws {
        let run = try run()
        var selection = StageSelection()
        #expect(selection.shown(in: run) == nil && selection.drawer(in: run) == nil)
        selection.toggle(.work("wi-1"), in: run)
        #expect(selection.drawer(in: run) == .work("wi-1") && selection.target(in: run) == .work("wi-1"))
        selection.toggle(.work("wi-1"), in: run)
        #expect(selection.drawer(in: run) == nil && selection.target(in: run) == nil)
        // The result is asked about without a drawer.
        selection.toggle(.result, in: run)
        #expect(selection.target(in: run) == .result && selection.drawer(in: run) == nil)
        selection.toggle(.rfc, in: run)
        selection.close(in: run)
        #expect(selection.shown(in: run) == nil)
    }

    @Test func aRunInProgressShowsItsStepUntilItIsClosed() throws {
        let running = try run(phase: "Proposing")
        var selection = StageSelection()
        #expect(selection.drawer(in: running) == .proposal("prop-claude"))
        #expect(selection.target(in: running) == nil)
        selection.close(in: running)
        #expect(selection.drawer(in: running) == nil)
        #expect(try run(phase: "Unifying").currentStep == .result)
    }

    @Test func aStageBelongsToItsRun() throws {
        var selection = StageSelection()
        selection.toggle(.work("wi-1"), in: try run())
        #expect(selection.target(in: try run(id: "next")) == nil)
        selection.toggle(.work("gone"), in: try run())
        #expect(selection.target(in: try run()) == nil)
    }

    @Test func digest() throws {
        let digest = RunDigest(try run())
        #expect(digest.resolved == 1 && digest.verified == 1 && digest.reviews == 2 && digest.crossCompany == 2)
        #expect(digest.contested.isEmpty && !digest.isEmpty)
        let last = #""verdict":"OK","critique":"Correct""#
        #expect(runFixture.contains(last))
        let objected = runFixture.replacingOccurrences(of: last, with: #""verdict":"DISPUTE","critique":"No""#)
        #expect(RunDigest(try Fixtures.decode(objected)).contested == ["wi-2"])
    }

    @Test func projectOrder() throws {
        let rooms: [RoomListEntry] = try Fixtures.decode(
            #"[{"room":"p","project":{"name":"P","path":"/p"}},{"room":"old","project":null},{"room":"main","project":null}]"#)
        #expect(RoomListEntry.ordered(rooms, current: "p").map(\.room) == ["main", "p"])
        #expect(RoomListEntry.ordered(rooms, current: "old").map(\.room) == ["main", "p", "old"])
        #expect(RoomListEntry.ordered([], current: "").map(\.room) == ["main"])
        #expect(L10n.$override.withValue(.en) { RoomListEntry.ordered([], current: "")[0].title } == "New Idea")
    }

    @Test func modelsOfANewRun() throws {
        let claude = try ProviderTests.provider("claude")
        let codex = try ProviderTests.provider("codex")
        let gateway = try ProviderTests.provider("gateway", kind: "http", custom: true)
        let all = [claude, codex, gateway, try ProviderTests.provider("chatgpt"), try ProviderTests.provider("agy", "needs_auth")]
        var choice = SeatChoice(members: [], providers: all, leftOut: [])
        #expect(choice.nodes == ["claude", "codex", "gateway"])
        choice = SeatChoice(members: [], providers: all, leftOut: choice.leftOut(toggling: "gateway"))
        #expect(choice.nodes == ["claude", "codex"])
        #expect(choice.leftOut(toggling: "gateway").isEmpty)
        // One model takes two roles, and it cannot be left out.
        choice = SeatChoice(members: [], providers: [claude], leftOut: [])
        #expect(choice.nodes == ["claude:architect", "claude:skeptic"] && choice.leftOut(toggling: "claude").isEmpty)
        #expect(SeatChoice(members: [], providers: [], leftOut: []).hasNobody == false)
        #expect(SeatChoice(members: [], providers: [try ProviderTests.provider("claude", "needs_auth")], leftOut: []).hasNobody)
        var seat: MemberRecord = try Fixtures.decode(Fixtures.member)
        #expect(SeatChoice(members: [seat], providers: all, leftOut: []).pinned.isEmpty)
        let first = seat
        seat.who = "second"
        choice = SeatChoice(members: [first, seat], providers: all, leftOut: [])
        #expect(choice.pinned == ["claude", "second"] && choice.nodes == nil)
    }

    @Test func attachments() throws {
        let file = Attachment(name: "a.md", text: "x\n````\ny")
        let sent = Attachment.join("目标", [file])
        #expect(sent.contains("### a.md\n`````\n") && Attachment.strip(sent) == "目标")
        #expect(Attachment.strip(sent + "\n\n修订：改") == "目标\n\n修订：改")
        #expect(Attachment.join("目标", []) == "目标" && Attachment.strip("目标") == "目标")
        #expect(try Attachment.adding([Attachment(name: "a.md", text: "new")], to: [file]).map(\.text) == ["new"])
        let many = (0..<6).map { Attachment(name: "\($0)", text: "") }
        #expect(throws: UserError.self) { try Attachment.adding(many, to: []) }
        let folder = FileManager.default.temporaryDirectory
        for (name, data) in [
            ("\(UUID()).md", Data(count: 32 * 1024)), ("\(UUID()).png", Data([1])), ("\(UUID()).txt", Data([0xff, 0xfe, 0xfd])),
        ] {
            let url = folder.appending(path: name)
            try data.write(to: url)
            defer { try? FileManager.default.removeItem(at: url) }
            #expect(throws: UserError.self) { try Attachment(reading: url) }
        }
    }

    @Test func startSendsModelsFilesAndTitle() async throws {
        let (store, log) = makeStore()
        store.providerStatuses = [try ProviderTests.provider("claude"), try ProviderTests.provider("codex")]
        store.draft.controlGoal = "比较延迟"
        store.draft.files = [Attachment(name: "a.md", text: "MARK")]
        await #expect(throws: UserError.self) { try await store.submitControl(.start, text: " ") }
        try await store.submitControl(.start, text: "比较延迟")
        let sent = try #require(await log.last("control.start"))
        #expect(sent["nodes"] == .array(["claude", "codex"]) && sent["title"] == "比较延迟" && sent["kind"] == "idea")
        #expect(sent["goal"]?.text?.contains("MARK") == true)
        #expect(store.draft.controlGoal.isEmpty && store.draft.files.isEmpty)
    }

    @Test func aQuickQuestionLeavesTheDraftAlone() async throws {
        let (store, log) = makeStore()
        let stage = try #require(try run().target(.work("wi-2")))
        store.draft.stageTexts[stage.draftKey] = "改为 p99"
        store.draft.files = [Attachment(name: "a.md", text: "MARK")]
        try await store.submitControl(.explain(stage), text: "为什么？", withFiles: false)
        #expect(await log.last("control.explain")?["question"] == "为什么？")
        #expect(store.draft.stageTexts[stage.draftKey] == "改为 p99" && store.draft.files.count == 1 && store.asking.isEmpty)
        try await store.submitControl(.revise(stage), text: "改为 p99")
        let sent = try #require(await log.last("control.revise_stage"))
        // The engine keeps the models of the run.
        #expect(sent["nodes"] == nil && sent["targetKind"] == "work_item" && sent["instruction"]?.text?.contains("MARK") == true)
        #expect(store.draft.stageTexts.isEmpty && store.draft.files.isEmpty)
    }

    @Test func planBanner() throws {
        func state(_ status: String, isDrafting: Bool = false) throws -> PlanBannerState? {
            PlanBannerState(plan: PlanView(try Fixtures.snapshot(plan: Fixtures.plan(status: status))), isDrafting: isDrafting)
        }
        try L10n.$override.withValue(.zh) {
            let draft = try #require(try state("draft"))
            #expect(draft.title == "代码执行计划 v3" && draft.action == "查看与审批" && draft.needsUser)
            #expect(try state("done")?.status == "待合入")
            #expect(try state("running")?.isWorking == true && state("cancelled") == nil)
            #expect(try state("draft", isDrafting: true)?.needsUser == false)
            #expect(PlanBannerState(plan: nil, isDrafting: false) == nil)
        }
    }

    @Test func thePlanStartsFromGoalAndConclusion() throws {
        let idea = try run().planIdea
        #expect(idea.hasPrefix("Measure latency\n\nCompare p95"))
        #expect("一二三四五".limited(to: 4, note: "…") == "一二三…" && "一二".limited(to: 4) == "一二")
    }
}
