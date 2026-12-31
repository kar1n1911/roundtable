import Foundation
import Testing

@testable import RoundtableMac

/// What runs beside the user's work must neither block it nor repeat itself.
@MainActor
@Suite struct BackgroundTests {
    /// Answers questions only after a minute, unless the request is cancelled.
    private actor Engine {
        private(set) var calls: [(method: String, params: JSONValue)] = []
        private var isRunning = false
        private var pausedMethod: String?
        private var paused: CheckedContinuation<Void, Never>?

        func pauseNext(_ method: String) { pausedMethod = method }
        func resume() { paused?.resume(); paused = nil }
        var waiting: Bool { paused != nil }

        func setRunning(_ value: Bool) { isRunning = value }
        func count(_ method: String, room: String? = nil) -> Int {
            calls.count { $0.method == method && (room == nil || $0.params["room"]?.text == room) }
        }
        func last(_ method: String) -> JSONValue? { calls.last { $0.method == method }?.params }

        func answer(_ method: String, _ params: JSONValue) async throws -> String {
            calls.append((method, params))
            if pausedMethod == method {
                pausedMethod = nil
                await withCheckedContinuation { paused = $0 }
            }
            let room = params["payload"]?["room"]?.text ?? params["room"]?.text ?? "a"
            let result: String
            switch method {
            case "control.explain":
                try await Task.sleep(for: .seconds(60))
                result = runFixture
            case "studio.rooms":
                result = #"{"current":"a","rooms":[{"room":"a","project":null},{"room":"b","project":null},{"room":"c","project":null}]}"#
            case "studio.history": result = #"{"items":[]}"#
            case "providers.list", "providers.status": result = #"{"providers":[]}"#
            case "control.project_brief": result = briefFixture
            case "control.runs":
                let phase = room == "b" ? "Proposing" : "Completed"
                result = #"{"runs":[{"runId":"r","phase":"\#(phase)","title":"跑 \#(room)","startedAt":"today"}]}"#
            case "studio.command": result = String(decoding: try JSONEncoder().encode(Fixtures.snapshot(room: room)), as: UTF8.self)
            default: result = runFixture.replacingOccurrences(of: #""running":false"#, with: #""running":\#(isRunning)"#)
            }
            return #"{"ok":true,"result":\#(result)}"#
        }
    }

    private struct SilentNotifier: StatusNotifier {
        func notify(title: String, body: String) {}
    }

    private func makeStore() -> (StudioStore, Engine) {
        let engine = Engine()
        let store = StudioStore(
            supervisor: DaemonSupervisor(port: 1, binary: nil),
            transport: StubTransport { try await engine.answer($0, $1) }, notifier: SilentNotifier())
        store.enter("a")
        return (store, engine)
    }

    @Test(.timeLimit(.minutes(1))) func stoppingWorksWhileAnAnswerIsAwaited() async throws {
        let (store, engine) = makeStore()
        let run: RunSnapshot = try Fixtures.decode(runFixture)
        let stage = try #require(run.target(.work("wi-2")))
        store.draft.stageTexts[stage.draftKey] = "为什么？"
        let question = Task { try await store.submitControl(.explain(stage), text: "为什么？") }
        while await engine.count("control.explain") == 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(store.asking["a"]?.text == "为什么？" && store.controlPending.isEmpty)

        store.controlPending.insert("a")
        try await store.submitControl(.stop)
        #expect(await engine.count("control.cancel") == 1)
        #expect(store.stoppingControls.isEmpty && store.explaining == ["a"])
        store.controlPending = []

        store.cancelExplain()
        try await question.value
        #expect(store.asking.isEmpty && store.explaining.isEmpty && store.explainTasks.isEmpty && store.toast == nil)
        // The question can be sent again.
        #expect(store.draft.stageTexts[stage.draftKey] == "为什么？")
    }

    @Test(.timeLimit(.minutes(1))) func aBurstOfEventsIsReadOnce() async throws {
        let (store, engine) = makeStore()
        for _ in 0..<50 { store.refreshInBackground() }
        while !store.background.isIdle { try await Task.sleep(for: .milliseconds(1)) }
        #expect(await engine.count("control.snapshot") == 1)
        #expect(await engine.count("studio.command") == 1)
        // It is ready for the next event.
        store.refreshInBackground()
        while !store.background.isIdle { try await Task.sleep(for: .milliseconds(1)) }
        #expect(await engine.count("control.snapshot") == 2)
    }

    @Test(.timeLimit(.minutes(1))) func changesDuringAReadLeadToOneMore() async throws {
        let jobs = Coalescer()
        let (gate, opening) = AsyncStream.makeStream(of: Void.self)
        var runs = 0
        var others = 0
        let job: @MainActor () async -> Void = {
            runs += 1
            if runs == 1 { for await _ in gate { break } }
        }
        jobs.run("a", job)
        while runs == 0 { try await Task.sleep(for: .milliseconds(1)) }
        for _ in 0..<20 { jobs.run("a", job) }
        jobs.run("b") { others += 1 }
        while others == 0 { try await Task.sleep(for: .milliseconds(1)) }
        // Another room does not wait.
        #expect(runs == 1 && others == 1)
        opening.yield()
        while !jobs.isIdle { try await Task.sleep(for: .milliseconds(1)) }
        #expect(runs == 2)
    }

    @Test func aRunInProgressDescribesTheProjectOnce() async throws {
        let (store, engine) = makeStore()
        await engine.setRunning(true)
        for _ in 0..<3 { try await store.refreshControl("a") }
        #expect(await engine.count("control.project_brief") == 1)
        await engine.setRunning(false)
        try await store.refreshControl("a")
        #expect(await engine.count("control.project_brief") == 2)
    }

    @Test func otherRoomsAreReadWithoutTheirRuns() async throws {
        let (store, engine) = makeStore()
        try await store.refresh()
        #expect(store.liveControls == ["b": "跑 b"])
        #expect(await engine.count("control.snapshot", room: "b") == 0)
        #expect(await engine.count("control.runs", room: "c") == 1)
    }

    @Test(.timeLimit(.minutes(1))) func manualRefreshDuringCachedProbe() async throws {
        let (store, engine) = makeStore()
        await engine.pauseNext("providers.status")
        let polling = Task { await store.refreshProviderStatuses() }
        while await !engine.waiting { await Task.yield() }
        await store.refreshProviderStatuses(force: true)
        await store.refreshProviderStatuses(force: true)
        await engine.resume()
        await polling.value
        #expect(await engine.count("providers.status") == 2)
        #expect(await engine.last("providers.status")?["force"] == .bool(true))
    }

    @Test(.timeLimit(.minutes(1))) func abandonedRefreshCannotReplaceTheNextRoomList() async throws {
        let (store, engine) = makeStore()
        await engine.pauseNext("studio.rooms")
        let polling = Task { try await store.refresh() }
        while await !engine.waiting { await Task.yield() }
        store.navigationVersion += 1
        store.enter("b")
        await engine.resume()
        try await polling.value
        #expect(store.rooms.isEmpty && store.controlSnapshot == nil)
    }

    @Test func manualChecksBypassCache() async throws {
        let (store, engine) = makeStore()
        await store.refreshProviderStatuses()
        #expect(await engine.last("providers.status")?["force"] == .bool(false))
        await store.refreshProviderStatuses(force: true)
        #expect(await engine.last("providers.status")?["force"] == .bool(true))
    }

    @Test func aCancelledRequestIsNotAConnectionError() async throws {
        // Accepts the connection but never answers.
        let port = try #require(LoopbackPort.pickFree())
        let listener = Process()
        listener.executableURL = URL(filePath: "/usr/bin/nc")
        listener.arguments = ["-l", "127.0.0.1", String(port)]
        listener.standardInput = Pipe()
        listener.standardOutput = FileHandle.nullDevice
        try listener.run()
        defer { listener.terminate() }
        try await Task.sleep(for: .milliseconds(200))
        let request = Task { try await HttpTransport(port: port).post(Data("{}".utf8), timeout: 20) }
        try await Task.sleep(for: .milliseconds(200))
        request.cancel()
        await #expect(throws: CancellationError.self) { try await request.value }
    }
}
