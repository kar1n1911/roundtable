import Foundation
import Testing

@testable import RoundtableMac

@Suite struct ModelTests {
    @Test func snapshotDecodes() throws {
        let snapshot = try Fixtures.snapshot()
        #expect(snapshot.permission == .workspace)
        #expect(snapshot.project?.name == "app")
        #expect(snapshot.peers[0].effort == .fixed("high"))
        #expect(snapshot.events[0].task == 1)
        #expect(Labels.event(snapshot.events[0]) == "新任务 #1")
        #expect(StudyView(snapshot) == nil && PlanView(snapshot) == nil && RoomStatus(snapshot) == nil)
    }

    @Test func effortKeepsItsWireForm() throws {
        for (json, mode) in [("\"auto\"", EffortMode.auto), ("\"default\"", .modelDefault), (#"{"fixed":"max"}"#, .fixed("max"))] {
            #expect(try Fixtures.decode(json) as EffortMode == mode)
            #expect(String(decoding: try JSONEncoder().encode(mode), as: UTF8.self) == json)
        }
    }

    @Test func providerCompanies() throws {
        func provider(_ company: String) throws -> ProviderInfo {
            try Fixtures.decode(
                #"{"id":"x","label":"X","isNativeCli":true,"defaultRole":"engineer","defaultEffort":"auto","company":\#(company)}"#)
        }
        #expect(try provider(#""OpenAi""#).company == "OpenAI")
        #expect(try provider(#"{"Other":"Mistral"}"#).company == "Mistral")
    }

    @Test func studyStages() throws {
        let study = try #require(StudyView(try Fixtures.snapshot(study: Fixtures.study)))
        #expect(study.isActive && study.canSkipSeat)
        #expect(study.stages.map(study.status) == [.published, .running, .waiting, .waiting])
        #expect(study.seats.filter(\.needsRetry).map(\.who) == ["b"])
        var finished = study
        finished.phase = "done"
        finished.published = ["answer", "review", "summary"]
        #expect(finished.status(of: "verify") == .skipped)
    }

    @Test func planDetails() throws {
        let plan = try #require(PlanView(try Fixtures.snapshot(plan: Fixtures.plan(status: "blocked"))))
        #expect(plan.goal == "建议目标" && plan.originalIdea == "原想法" && plan.specHash == "abc")
        #expect(plan.tasks[0].checks[0].mustKeepPassing)
        #expect(plan.progress["one"]?.awaitsDecision == true)
        #expect(plan.attention == .blocked && plan.isReplaceable)
    }

    @Test(arguments: [
        ("planning", RoomStatus.drafting), ("draft", .awaitsApproval), ("running", .running), ("done", .awaitsMerge),
    ])
    func roomStatus(status: String, expected: RoomStatus) throws {
        #expect(RoomStatus(try Fixtures.snapshot(plan: Fixtures.plan(status: status))) == expected)
    }

    @Test func planNestedByTheOldPlugin() throws {
        let json = #"{"version":1,"status":"draft","hash":"h","forecast":{"text":"5 分钟"},"spec":{"question":"问？","plan":{"goal":"g","tasks":[]}}}"#
        let plan = try #require(PlanView(try Fixtures.snapshot(plan: json)))
        #expect(plan.goal == "g" && plan.specHash == "h" && plan.question == "问？" && plan.forecast == "5 分钟")
    }

    @Test func ownWorkIsNotReviewed() {
        var task = BoardTask(id: 1, title: "", state: "review", owner: userName, result: nil)
        #expect(!task.operations.contains(.approve))
        task.owner = "claude"
        #expect(task.operations == [.approve, .reject, .reclaim, .close])
    }

    @Test func teamFiles() throws {
        let team = try TeamFile.parse(#"{"version":1,"name":"T","members":[{"who":"A","provider":"local","port":1234}]}"#)
        #expect(team.members[0].effort == "auto" && team.members[0].port == 1234)
        #expect(try TeamFile.parse(team.json()) == team)
        #expect(throws: UserError.self) { try TeamFile.parse(#"{"version":2,"name":"T","members":[]}"#) }
        var member: MemberRecord = try Fixtures.decode(Fixtures.member)
        #expect(try TeamFile(exporting: [member], name: "x").members[0].effort == "high")
        member.who = "a"
        #expect(team.conflicts(with: [member]) == ["A"])
    }

    @Test func eventTimes() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(secondsFromGMT: 8 * 3600))
        let now = try Date("2026-12-28T06:00:00Z", strategy: .iso8601)
        #expect(Labels.eventTime("2026-12-27 21:02:38", now: now, calendar: calendar) == "05:02")
        #expect(Labels.eventTime("2026-12-25 21:02:38", now: now, calendar: calendar) == "12月26日 05:02")
        #expect(Labels.eventTime("?", now: now, calendar: calendar) == "?")
    }

    @Test func studyDraftChecks() throws {
        var snapshot = try Fixtures.snapshot()
        var draft = RoomDraft()
        #expect(throws: UserError("先说说你的想法")) { try draft.startCommand(in: snapshot) }
        draft.question = " 问题 "
        draft.setup.budget = 64
        #expect(try draft.startCommand(in: snapshot).question == "问题")
        draft.setup.manualSeats = ["claude"]
        #expect(throws: UserError("独立研究至少需要两位成员")) { try draft.startCommand(in: snapshot) }
        snapshot.peers[0].paused = true
        #expect(draft.setup.unavailableSeats(in: snapshot) == ["claude"])
        draft.setup = StudySetup(
            workflow: WorkflowTemplate(name: "a", brief: "b", requirement: "c", minFiles: 1, output: "d"))
        #expect(throws: UserError("此工作流至少需要 1 份材料")) { try draft.startCommand(in: snapshot) }
    }
}
