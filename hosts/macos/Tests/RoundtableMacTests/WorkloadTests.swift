import SwiftUI
import Testing

@testable import RoundtableMac

/// Uses the same data and expects the same texts as `ui/tests/workload.test.mjs`.
struct WorkloadTests {
    private static let workload = """
        [{"who":"agy","drafted":0,"implemented":0,"reviewed":12,"share":21},
         {"who":"codex","drafted":0,"implemented":16,"reviewed":0,"share":44},
         {"who":"claude","drafted":1,"implemented":7,"reviewed":11,"share":35}]
        """
    private static let codexOnly = #"{"who":"codex","drafted":0,"implemented":16,"reviewed":0,"share":44}"#

    private static func implement(_ who: String = "codex") -> String {
        #"{"who":"\#(who)","model":"m","account":"\#(who)/*","kind":"implement","calls":1,"elapsedMs":61000,"load":1184}"#
    }

    private static func review(_ who: String = "claude", _ verdict: String? = nil) -> String {
        let ending = verdict.map { #","verdict":"\#($0)""# } ?? ""
        return #"{"who":"\#(who)","model":"m","account":"\#(who)/*","kind":"review","calls":1,"elapsedMs":24000,"load":496\#(ending)}"#
    }

    private func plan(_ status: String = "running", workload: String? = nil) throws -> PlanView {
        let extra = workload.map { ",\"workload\":\($0)" } ?? ""
        return try #require(PlanView(Fixtures.snapshot(plan: Fixtures.plan(status: status, extra: extra))))
    }

    private func attempt(_ work: String?) throws -> PlanView.Attempt {
        let field = work.map { ",\"work\":\($0)" } ?? ""
        return PlanView.Attempt(
            try Fixtures.decode("{\"attempt\":1,\"state\":\"failed\",\"kind\":\"test\",\"calls\":2\(field)}") as JSONValue)
    }

    private func inBoth(_ text: () -> String?) -> [String?] {
        [ResolvedLanguage.zh, .en].map { L10n.$override.withValue($0, operation: text) }
    }

    @Test func theSplitIsSortedByShareAndLeavesOutEmptyParts() throws {
        let workload = try plan(workload: Self.workload).workload
        #expect(workload.shares.map(\.who) == ["codex", "claude", "agy"])
        #expect(
            inBoth { workload.text } == [
                "codex 实现 16 · claude 起草 1、实现 7、复核 11 · agy 复核 12",
                "codex implements 16 · claude drafts 1, implements 7, reviews 11 · agy reviews 12",
            ])
        let hints = inBoth { workload.hint }
        #expect(hints[0] == "按任务大小和调用次数估算的工作量占比，不是账号额度\ncodex 44% · claude 35% · agy 21%")
        #expect(hints[1]?.contains("not account quota") == true)
    }

    @Test func onlyADraftShowsAPlannedSplit() {
        #expect(inBoth { PlanWorkload.label(status: "draft") } == ["预计分工", "Planned split"])
        for status in ["running", "blocked", "done", "stopped"] {
            #expect(inBoth { PlanWorkload.label(status: status) } == ["分工", "Work split"])
        }
    }

    @Test(arguments: [
        nil, "null", "\"x\"", "[]", "[\(codexOnly)]",
        "[\(codexOnly),{\"who\":\"agy\",\"drafted\":0,\"implemented\":0,\"reviewed\":0,\"share\":0}]",
        "[\(codexOnly),{\"implemented\":3}]",
    ])
    func theLineNeedsTwoMembersWithWork(_ workload: String?) throws {
        let text = try plan(workload: workload).workload.text
        #expect(text == nil)
    }

    @Test func membersWithEqualSharesKeepTheOrderOfTheEngine() throws {
        let rows = ["c", "a", "b"].map { "{\"who\":\"\($0)\",\"implemented\":1,\"share\":33}" }
        let workload = try plan(workload: "[\(rows.joined(separator: ","))]").workload
        #expect(inBoth { workload.text }[0] == "c 实现 1 · a 实现 1 · b 实现 1")
    }

    @Test(arguments: [
        ("[\(implement()),\(review("claude", "OK"))]", "codex 实现 · claude 复核", "codex implemented · claude reviewed"),
        ("[\(implement())]", "codex 实现 · 未到复核", "codex implemented · not reviewed yet"),
        (
            "[\(implement()),\(review("agy")),\(review("claude", "DISPUTE"))]", "codex 实现 · agy 复核未完成 · claude 复核",
            "codex implemented · agy did not finish the review · claude reviewed"
        ),
        ("[\(review("claude", "OK_WITH_NOTES"))]", "claude 复核", "claude reviewed"),
        (nil, "", ""),
        (
            "[\(implement()),\(implement()),\(review()),\(review("claude", "OK"))]", "codex 实现 · claude 复核",
            "codex implemented · claude reviewed"
        ),
        ("[\(implement()),\(review()),\(review())]", "codex 实现 · claude 复核未完成", "codex implemented · claude did not finish the review"),
    ] as [(String?, String, String)])
    func eachAttemptNamesWhoReallyWorkedOnIt(_ work: String?, _ chinese: String, _ english: String) throws {
        let attempt = try attempt(work)
        #expect(inBoth { attempt.work.text } == [chinese, english])
    }

    @Test(arguments: [
        ("没有交出终稿，只返回了过程说明", "No final text, only notes about the process"),
        ("读取文件的请求被拒绝，没有交出终稿", "A request to read files was denied, so there is no final text"),
        ("命令请求被拒绝，没有交出终稿", "A request to run a command was denied, so there is no final text"),
        ("工具请求被拒绝，没有交出终稿", "A request to use a tool was denied, so there is no final text"),
    ])
    func theReasonOfAFailedSeatIsReadable(_ reason: String, _ english: String) throws {
        let study = """
            {"round":"r","phase":"answer","seats":[{"who":"agy","state":"failed","reason":"\(reason)"}]}
            """
        let snapshot = try Fixtures.snapshot(study: study)
        let seat = try #require(StudyView(snapshot)?.seats.first)
        #expect(seat.needsRetry)
        #expect(inBoth { Labels.diagnostic(seat.reason) } == [reason, english])
    }

    @Test func notesAboutTheSizeOfTasksAreTranslated() {
        L10n.$override.withValue(.en) {
            #expect(Labels.diagnostic("T5 较大，涉及 7 个文件") == "T5 is large and covers 7 files")
            #expect(Labels.diagnostic("小任务过多：a、b") == "Too many small tasks: a, b")
            #expect(Labels.diagnostic("预计 331 分钟") == "About 331 minutes")
            #expect(Labels.diagnostic("已调整任务粒度") == "Adjusted the size of the tasks")
        }
    }

    /// The line takes its own height in a narrow window too, and takes none without data.
    @MainActor @Test func theLineWrapsAndDisappears() throws {
        func height(_ plan: PlanView, width: CGFloat) -> CGFloat {
            NSHostingController(rootView: WorkloadLine(plan: plan)).sizeThatFits(in: CGSize(width: width, height: 1000)).height
        }
        let full = try plan(workload: Self.workload)
        let empty = try plan()
        #expect(height(full, width: 900) > 10)
        #expect(height(full, width: 240) > height(full, width: 900) * 1.5)
        #expect(height(empty, width: 900) == 0)
    }
}
