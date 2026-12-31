import Foundation
import Observation
import Testing
import os

@testable import RoundtableMac

@MainActor
private final class RecordingNotifier: StatusNotifier {
    var bodies: [String] = []
    func notify(title: String, body: String) { bodies.append(body) }
}

@MainActor
@Suite struct StoreTests {
    /// Drafts wait until the plan is stopped, as the engine's do.
    private actor Engine {
        private var draft: CheckedContinuation<Void, Never>?
        var hasDraft: Bool { draft != nil }

        func answer(_ method: String, _ params: JSONValue) async throws -> String {
            let payload = params["payload"]
            let room = payload?["room"]?.text ?? params["room"]?.text ?? "main"
            switch method {
            case "studio.rooms": return ok(#"{"current":"a","rooms":[{"room":"a","project":{"name":"甲","path":"/a"}},{"room":"b","project":null}]}"#)
            case "workflows.list": return ok(#"{"items":[]}"#)
            case "studio.history": return ok(#"{"items":[{"round":"r1","question":"旧题","phases":["summary"],"source":null}]}"#)
            case "studio.report": return ok(#"{"documents":[{"label":"A","who":"claude","body":"结论"}]}"#)
            case "providers.list", "providers.status": return ok(#"{"providers":[]}"#)
            default: break
            }
            switch payload?["action"]?.text {
            case "generate_draft":
                await withCheckedContinuation { draft = $0 }
                return #"{"ok":false,"error":"起草已停止"}"#
            case "stop":
                draft?.resume()
                draft = nil
            case "say" where payload?["body"] == "坏": return #"{"ok":false,"error":"不能发送"}"#
            default: break
            }
            return ok(String(decoding: try JSONEncoder().encode(Fixtures.snapshot(room: room)), as: UTF8.self))
        }

        private func ok(_ result: String) -> String { #"{"ok":true,"result":\#(result)}"# }
    }

    private func makeStore() async throws -> (StudioStore, Engine) {
        let engine = Engine()
        let store = StudioStore(
            supervisor: DaemonSupervisor(port: 1, binary: nil),
            transport: StubTransport { try await engine.answer($0, $1) }, notifier: RecordingNotifier())
        try await store.loadAll()
        return (store, engine)
    }

    @Test func loadsTheCurrentRoom() async throws {
        let (store, _) = try await makeStore()
        #expect(store.room == "a" && store.snapshot?.room == "a" && store.rooms.count == 2)
    }

    @Test func aRefreshWithoutNewsRedrawsNothing() async throws {
        let (store, _) = try await makeStore()
        try await store.refresh()
        let isChanged = OSAllocatedUnfairLock(initialState: false)
        withObservationTracking {
            _ = (store.rooms, store.snapshot, store.statuses, store.providers, store.history)
            _ = (store.liveControls, store.controlRuns, store.controlSnapshot, store.projectBrief, store.isNewIdea)
        } onChange: {
            isChanged.withLock { $0 = true }
        }
        try await store.refresh()
        #expect(!isChanged.withLock { $0 })
        store.update(\.statuses["a"], .running)
        #expect(isChanged.withLock { $0 })
    }

    @Test func draftBlocksNeitherSwitchingNorStopping() async throws {
        let (store, engine) = try await makeStore()
        store.draft.goal = "想法"
        let drafting = Task { try await store.generateDraft() }
        while await !engine.hasDraft { await Task.yield() }
        #expect(store.isDrafting)
        await #expect(throws: UserError.self) { try await store.generateDraft() }
        // Another room stays usable, and so do short commands in this one.
        try await store.execute(.discussion(.say(room: "a", body: "x")))
        try await store.selectRoom("b")
        #expect(!store.isDrafting && store.draft.goal.isEmpty)
        try await store.selectRoom("a")
        try await store.stopDraft()
        try await drafting.value
        #expect(!store.isDrafting && store.toast?.text == "已停止起草" && store.toast?.isError == false)
        #expect(store.draft.goal == "想法")
    }

    @Test func failedCommandsReleaseTheRoom() async throws {
        let (store, _) = try await makeStore()
        await #expect(throws: ServerError(message: "不能发送")) {
            try await store.execute(.discussion(.say(room: "a", body: "坏")))
        }
        #expect(store.submitting.isEmpty)
    }

    @Test func sentTextIsClearedOnlyWhenUnchanged() async throws {
        let (store, _) = try await makeStore()
        store.draft.controlGoal = "一"
        store.clearSent(\.controlGoal, "一", in: "a")
        #expect(store.draft.controlGoal.isEmpty)
        store.draft.controlGoal = "一，又改了"
        store.clearSent(\.controlGoal, "一", in: "a")
        #expect(store.draft.controlGoal == "一，又改了")
    }

    @Test func finishedWorkIsAnnouncedOnce() async throws {
        let (store, _) = try await makeStore()
        let notifier = try #require(store.notifier as? RecordingNotifier)
        store.accept(try Fixtures.snapshot(room: "a", plan: Fixtures.plan(status: "planning")))
        #expect(store.isDrafting)
        for _ in 0..<2 { store.accept(try Fixtures.snapshot(room: "a", plan: Fixtures.plan(status: "draft"))) }
        #expect(notifier.bodies == ["计划已起草，等你批准"])
    }

    @Test func fullAccessAsksFirst() async throws {
        let (store, _) = try await makeStore()
        store.requestPermission(.full)
        #expect(store.confirmation?.isDestructive == true && store.confirmation?.place == .settings && store.submitting.isEmpty)
    }

    @Test func oldReportsContinueInTheStudio() async throws {
        let (store, _) = try await makeStore()
        #expect(store.hasArchive)
        store.isArchiveOpen = true
        try await store.continueFromReport(try #require(store.history.first))
        #expect(store.draft.controlGoal.contains("旧题") && store.draft.controlGoal.contains("结论"))
        #expect(!store.isArchiveOpen && store.workspace == .convergence)
    }

    @Test func droppedFilesAndFolders() async throws {
        let (store, _) = try await makeStore()
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appending(path: "a.md")
        try "# A".write(to: file, atomically: true, encoding: .utf8)
        try store.attach([file])
        #expect(store.draft.files == [Attachment(name: "a.md", text: "# A")])
        #expect(!store.receive([]) && store.receive([folder]))
        while store.snapshotVersion < 4 { await Task.yield() }
        #expect(store.toast == nil)
    }
}
