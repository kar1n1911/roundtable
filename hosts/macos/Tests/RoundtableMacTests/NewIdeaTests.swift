import Foundation
import Testing

@testable import RoundtableMac

@MainActor
@Suite struct NewIdeaTests {
    /// Two finished ideas in `main`, until one is set to run.
    private actor Engine {
        private var isRunning = false
        func setRunning(_ value: Bool) { isRunning = value }

        func answer(_ method: String, _ params: JSONValue) throws -> String {
            let room = params["payload"]?["room"]?.text ?? params["room"]?.text ?? "main"
            let result: String
            switch method {
            case "studio.rooms": result = #"{"current":"main","rooms":[{"room":"main","project":null},{"room":"p","project":{"name":"P","path":"/p"}}]}"#
            case "workflows.list", "studio.history": result = #"{"items":[]}"#
            case "providers.list", "providers.status": result = #"{"providers":[]}"#
            case "control.project_brief": result = briefFixture
            case "control.runs": result = #"{"runs":[\#(summary("latest")),\#(summary("older"))]}"#
            case "control.snapshot":
                let id = params["runId"]?.text ?? "latest"
                result = runFixture.replacingOccurrences(of: "sample", with: id)
                    .replacingOccurrences(of: #""running":false"#, with: #""running":\#(isRunning && id == "latest")"#)
            default: result = String(decoding: try JSONEncoder().encode(Fixtures.snapshot(room: room)), as: UTF8.self)
            }
            return #"{"ok":true,"result":\#(result)}"#
        }

        private func summary(_ id: String) -> String {
            #"{"runId":"\#(id)","phase":"Completed","title":"\#(id)","startedAt":"today"}"#
        }
    }

    private struct SilentNotifier: StatusNotifier {
        func notify(title: String, body: String) {}
    }

    private func makeStore() async throws -> (StudioStore, Engine) {
        let engine = Engine()
        let store = StudioStore(
            supervisor: DaemonSupervisor(port: 1, binary: nil),
            transport: StubTransport { try await engine.answer($0, $1) }, notifier: SilentNotifier())
        try await store.loadAll()
        return (store, engine)
    }

    @Test func clickingAgainLeavesTheFinishedIdea() async throws {
        let (store, _) = try await makeStore()
        #expect(store.shownRun?.runId == "latest")
        store.workspace = .plan
        store.draft.editingPlan = true
        store.draft.controlGoal = "半句话"
        try await store.startNewIdea()
        #expect(store.shownRun == nil && store.isNewIdea && store.ideaVisits == 1)
        #expect(store.workspace == .convergence && !store.draft.editingPlan && store.draft.controlGoal.isEmpty)
        #expect(store.previousIdea?.text == "半句话")
        #expect(store.controlRuns.map(\.runId) == ["latest", "older"])
        // Background reads must not bring the old result back.
        try await store.refresh()
        #expect(store.shownRun == nil)
    }

    @Test func earlierIdeasStayReachable() async throws {
        let (store, _) = try await makeStore()
        try await store.startNewIdea()
        try await store.selectControl("older")
        #expect(store.shownRun?.runId == "older")
        try await store.startNewIdea()
        #expect(store.shownRun == nil && store.selectedControlRunId == nil)
        try await store.selectControl(nil)
        #expect(store.shownRun?.runId == "latest")
    }

    @Test func comingFromAProjectStartsEmpty() async throws {
        let (store, _) = try await makeStore()
        try await store.selectRoom("p")
        #expect(store.shownRun != nil && !store.isNewIdea)
        try await store.startNewIdea()
        #expect(store.room == "main" && store.shownRun == nil && store.isNewIdea)
    }

    @Test func aRunInProgressIsShownAndKeptWhenItEnds() async throws {
        let (store, engine) = try await makeStore()
        try await store.selectRoom("p")
        await engine.setRunning(true)
        try await store.startNewIdea()
        #expect(store.shownRun?.running == true)
        try await store.selectControl("older")
        try await store.startNewIdea()
        #expect(store.shownRun?.runId == "latest" && !store.isNewIdea)
        await engine.setRunning(false)
        try await store.refresh()
        #expect(store.shownRun?.runId == "latest" && store.shownRun?.running == false)
    }
}

@Test func runMenusShowTheTime() {
    func title(_ start: String) -> String {
        RunSummary(runId: "r", title: "想法", phase: "Completed", startedAt: start, finishedAt: nil).menuTitle
    }
    #expect(title("2026-12-31T09:53:13.131953Z").hasPrefix("想法 · "))
    #expect(title("2026-12-31T09:53:13Z").hasPrefix("想法 · "))
    #expect(title("") == "想法")
}
