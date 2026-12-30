import Foundation
import SwiftUI
import Testing

@testable import RoundtableMac

let runFixture = #"""
{
 "runId":"sample","running":false,
 "charter":{"meta":{"kind":"Charter","name":"goal","generation":1,"resourceVersion":5},
  "spec":{"title":"Cache study","goal":"Measure latency","cwd":"."},
  "status":{"phase":"Completed","observedGeneration":1,"startedAt":"2026-01-01","finishedAt":"2026-01-02"}},
 "nodes":[{"meta":{"kind":"PeerNode","name":"claude","generation":1,"resourceVersion":7},
   "spec":{"company":"anthropic","runtime":"claude","role":"architect","model":"claude-opus-5-6"},
   "status":{"state":"Ready","activeLease":null,"completedCalls":3,"lastError":null}}],
 "proposals":[{"meta":{"kind":"Proposal","name":"prop-claude","generation":1,"resourceVersion":3},
   "spec":{"peer":"claude","company":"anthropic","model":"claude-opus-5-6"},
   "status":{"phase":"Submitted","thesis":"Compare distributions","proposedTasks":["Sample"],
    "rawMarkdown":"## Samples","durationMs":420}}],
 "rfc":{"meta":{"kind":"Rfc","name":"shared","generation":1,"resourceVersion":4},
  "spec":{"synthesizerCapable":["claude"]},
  "status":{"phase":"Ratified","critiques":[{"reviewer":"codex","reviewerCompany":"openai",
   "targetPeer":"claude","verdict":"DISPUTE","agreements":["Pair samples"],"disputes":["Mean"],
   "rawText":"Check tails","durationMs":10}],"agreements":["Pair samples"],
   "disputesResolved":[{"topic":"Metric","positions":"Mean vs p95","resolution":"Use p95"}],
   "sharedContract":"Report p95","synthesizedBy":"codex","durationMs":11}},
 "workItems":[
  {"meta":{"kind":"WorkItem","name":"wi-2","generation":1,"resourceVersion":12},
   "spec":{"title":"Compare latency","scope":"Analysis","deps":["wi-1"],"contract":"Report p95"},
   "status":{"phase":"Integrated","claimedBy":"codex","reviewer":"claude","finalMarkdown":"p95",
    "consults":[{"fromPeer":"codex","toPeer":"claude","toWorkItem":"wi-1","question":"Warm up?","reply":"Yes","durationMs":3}],
    "attempts":[{"attempt":1,"worker":"codex","workerCompany":"openai","outputMarkdown":"Mean","durationMs":3,
     "review":{"reviewer":"claude","reviewerCompany":"anthropic","verdict":"DISPUTE","critique":"Use p95","durationMs":2}},
     {"attempt":2,"worker":"codex","workerCompany":"openai","outputMarkdown":"p95","durationMs":4,
     "review":{"reviewer":"claude","reviewerCompany":"anthropic","verdict":"OK","critique":"Correct","durationMs":2}}]}},
  {"meta":{"kind":"WorkItem","name":"wi-1","generation":1,"resourceVersion":6},
   "spec":{"title":"Sample","scope":"Input","deps":[],"contract":"Pair"},
   "status":{"phase":"Integrated","claimedBy":"claude","reviewer":"codex","consults":[],"attempts":[],"finalMarkdown":"Paired"}}],
 "delivery":{"meta":{"kind":"Delivery","name":"result","generation":1,"resourceVersion":3},
   "spec":{"unifyFormat":"Markdown"},"status":{"phase":"Completed","executiveSummary":"Compare p95",
   "unifiedMarkdown":"## Results\nCompare paired samples.","unifiedBy":"claude","durationMs":32,
   "lineage":[{"heading":"Results","sourceWorkItems":["wi-1","wi-2"],"verifiedBy":["claude"],"resolvedDisputes":["Metric"]}]}},
 "events":[{"seq":1,"at":"2026-01-01","level":"Normal","reason":"Started","kind":"Charter","object":"goal","message":"Start"}]
}
"""#

let briefFixture = #"""
{"room":"a","projectState":"untouched_project","hasProject":true,"projectName":"app","projectPath":"/w/app",
 "gitBranch":"main","fileCount":3,"manifests":["package.json"],"topEntries":["src"],"readmeSummary":null,"runCount":0}
"""#

@MainActor
@Suite struct ControlTests {
    @Test func snapshotAndLayers() throws {
        let run = try JSONDecoder().decode(RunSnapshot.self, from: Data(runFixture.utf8))
        #expect(run.proposals.first?.status.proposedTasks == ["Sample"])
        #expect(run.rfc.status.disputesResolved.first?.resolution == "Use p95")
        #expect(run.rfc.status.critiques.first?.verdict == "DISPUTE")
        #expect(ControlGraph.layers(run.workItems).map { $0.map(\.id) } == [["wi-1"], ["wi-2"]])
        #expect(run.workItems[0].status.attempts.map { $0.review?.verdict } == ["DISPUTE", "OK"])
        #expect(run.workItems[0].status.consults.first?.toWorkItem == "wi-1")
        #expect(run.delivery.status.lineage.first?.sourceWorkItems == ["wi-1", "wi-2"])
        #expect(run.delivery.status.lineage.first?.verifiedBy == ["claude"])
    }

    @Test func views() {
        #expect(Workspace.allCases == [.convergence, .plan])
        #expect(L10n.$override.withValue(.zh) { Workspace.convergence.title } == "工作台")
        #expect(L10n.$override.withValue(.en) { Workspace.convergence.title } == "Studio")
    }

    @Test func methods() async throws {
        let client = RpcClient(transport: StubTransport { method, params in
            #expect(params["room"]?.text == "test")
            switch method {
            case "control.runs":
                return #"{"ok":true,"result":{"runs":[{"runId":"sample","phase":"Completed","title":"Cache","startedAt":"today"}]}}"#
            case "control.snapshot": #expect(params["runId"]?.text == "sample")
            case "control.start":
                #expect(params["goal"]?.text == "Measure")
                #expect(params["title"]?.text == "Cache")
                #expect(params["nodes"] == .array([.string("codex")]))
            case "control.cancel": break
            default: Issue.record("Unexpected method: \(method)")
            }
            return #"{"ok":true,"result":\#(runFixture)}"#
        })
        #expect(try await client.controlRuns(room: "test").first?.runId == "sample")
        _ = try await client.controlSnapshot(room: "test", runId: "sample")
        _ = try await client.controlStart(room: "test", goal: "Measure", title: "Cache", nodes: ["codex"])
        _ = try await client.controlCancel(room: "test")
    }
    @Test func historyAndRoomChanges() async throws {
        let transport = StubTransport { method, params in
            if method == "control.runs" {
                return #"{"ok":true,"result":{"runs":[{"runId":"sample","phase":"Completed","title":"Cache","startedAt":"today"}]}}"#
            }
            if method == "control.project_brief" { return #"{"ok":true,"result":\#(briefFixture)}"# }
            let current = runFixture.replacingOccurrences(of: #""running":false"#, with: #""running":true"#)
                .replacingOccurrences(of: "sample", with: "current")
            let data = params["runId"]?.text == "sample" ? runFixture : current
            return #"{"ok":true,"result":\#(data)}"#
        }
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil), transport: transport)
        store.enter("a")
        try await store.refreshControl("a")
        #expect(store.controlSnapshot?.runId == "current")
        try await store.selectControl("sample")
        #expect(store.controlSnapshot?.runId == "sample")
        #expect(store.controlRunning)
        #expect(store.projectBrief?.projectState == "untouched_project")
        store.enter("b")
        #expect(store.controlSnapshot == nil)
        #expect(store.selectedControlRunId == nil)
        #expect(store.controlRuns.isEmpty)
        #expect(!store.controlRunning)
    }
}
