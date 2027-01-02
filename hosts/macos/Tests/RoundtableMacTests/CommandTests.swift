import Foundation
import Testing

@testable import RoundtableMac

@Suite struct CommandTests {
    private func wire(_ command: StudioCommand) throws -> JSONValue { try .encoding(command) }

    @Test func fieldsStayInSnakeCase() throws {
        let approve = try wire(.plan(.approve(room: "r", repo: "/w", version: 3, specHash: "abc")))
        #expect(approve == .object([
            "domain": "plan",
            "payload": .object([
                "action": "approve", "room": "r", "repo": "/w", "version": 3, "spec_hash": "abc", "auto": false,
            ]),
        ]))
        let task = try wire(.discussion(.transitionTask(room: "r", id: 7, operation: .reject, note: "改")))
        #expect(task["payload"]?["task_id"] == 7 && task["payload"]?["op"] == "reject")
        let merge = try wire(.plan(.merge(room: "r", version: 2)))
        #expect(merge["payload"]?["action"] == "fast_forward_merge")
        let open = try wire(.workspace(.openDirectory(path: "/w", mode: .initGitRepo)))
        #expect(open["payload"]?["create_mode"] == "init_git_repo")
    }

    @Test func researchPayload() throws {
        var start = StartResearch(room: "r", question: "q")
        #expect(try wire(.research(.start(start)))["payload"]?["budget_kib"] == nil)
        start.budget = 64
        start.materials = [StudyMaterial(name: "a.md", text: "t", clipped: false)]
        start.continuation = ContinuationSource(round: "1", phase: "summary", kind: .ask)
        start.workflow = WorkflowTemplate(name: "w", minFiles: 1)
        let payload = try #require(try wire(.research(.start(start)))["payload"])
        #expect(payload["budget_kib"] == 64)
        #expect(payload["materials"]?.items.first?["name"] == "a.md")
        #expect(payload["continuation"]?["kind"] == "ask")
        #expect(payload["workflow"]?["minFiles"] == 1)
    }

    @Test func memberPayload() throws {
        let member = NewMember(
            room: "r", who: "a", provider: "codex", role: "engineer", model: "", effort: .fixed("low"), port: nil)
        let payload = try #require(try wire(.member(.add(member)))["payload"])
        #expect(payload["effort"]?["fixed"] == "low")
        #expect(payload == .object([
            "action": "add", "room": "r", "who": "a", "provider": "codex", "role": "engineer", "model": "",
            "effort": .object(["fixed": "low"]), "port": .null,
        ]))
    }

    @Test func kinds() {
        #expect(StudioCommand.plan(.stop(room: "r")).kind == .stop)
        #expect(StudioCommand.plan(.reviseDraft(room: "r", repo: "", change: "")).kind == .draft)
        #expect(StudioCommand.research(.cancel(room: "r", round: "")).kind == .stop)
        #expect(StudioCommand.discussion(.say(room: "r", body: "")).kind == .short)
    }
}
