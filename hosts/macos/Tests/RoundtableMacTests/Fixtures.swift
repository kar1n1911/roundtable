import Foundation

@testable import RoundtableMac

/// Payloads as `rt-server` writes them.
enum Fixtures {
    static let member = """
        {"room":"main","who":"claude","provider":"claude","runtime":"claude","role":"reviewer","model":"",
         "effort":{"fixed":"high"},"paused":false,"excluded":false,"health":"ok","state":"","credit":2,"cursor":0}
        """

    static let study = """
        {"room":"main","round":"0a1b2c3d-0000","question":"哪里最弱？","phase":"review","mode":"auto",
         "participants":["a","b","c"],"staffing":"自动选席","published":["answer"],"source":null,
         "seats":[{"who":"a","state":"review"},{"who":"b","state":"failed"},{"who":"c","state":"review"}]}
        """

    static func plan(status: String, extra: String = "") -> String {
        """
        {"room":"main","version":3,"status":"\(status)","goal":"原想法","specHash":"abc","repo":"/w/app",
         "runner":"node","base":"b","target":"main","error":"","forecast":"预计 25 分钟",
         "branch":{"name":"roundtable/plan-v3","commit":"c1","state":"open","target":"main"},
         "tasks":[{"id":"one","state":"blocked","worker":"codex","reviewer":"claude","awaitingDecision":true}],
         "spec":{"goal":"建议目标","constraints":"","coordinator":"","tasks":[
           {"id":"one","title":"改 A","acceptance":"能跑","owner":"","inputs":["README.md"],"files":["a.ts"],
            "deps":[],"checks":[{"name":"c","expect":"keep","script":"x"}]}]}\(extra)}
        """
    }

    /// Two tasks in each of the columns, all with long paths, as real plans have them.
    /// With `finished` tasks the plan is blocked at the one after them.
    static func widePlan(tasks count: Int, finished: Int? = nil, goal: String = "目标") -> String {
        let paths = { (task: Int) in
            (0..<7).map { "\"hosts/macos/Sources/RoundtableMac/Workspaces/Feature\(task)/GeneratedView\($0).swift\"" }
                .joined(separator: ",")
        }
        let steps = (1...7).map { "\($0)) 行为符合要求，失败时保留原来的状态。" }.joined() + "手测：打开两次。"
        let tasks = (0..<count).map { index in
            """
            {"id":"t\(index)","title":"任务 \(index)","acceptance":"\(steps)","owner":"",
             "inputs":[\(paths(index + 100))],"files":[\(paths(index))],
             "deps":[\(index < 2 ? "" : "\"t\(index - 2)\"")],"checks":[]}
            """
        }
        let progress = (0..<(finished.map { min($0 + 1, count) } ?? 0)).map { index in
            """
            {"id":"t\(index)","state":"\(index == finished ? "blocked" : "integrated")","worker":"codex",
             "reviewer":"claude"}
            """
        }
        return """
            {"room":"main","version":1,"status":"\(finished == nil ? "draft" : "blocked")","goal":"原想法","specHash":"abc",
             "workload":[{"who":"codex","implemented":11,"share":60},{"who":"claude","reviewed":16,"share":40}],
             "tasks":[\(progress.joined(separator: ","))],"spec":{"goal":"\(goal)","constraints":"","tasks":[\(tasks.joined(separator: ","))]}}
            """
    }

    static func snapshot(
        room: String = "main", study: String? = nil, plan: String? = nil, automation: String? = nil
    ) throws -> RoomSnapshot {
        let metadata = [study.map { "\"study\":\($0)" }, plan.map { "\"plan\":\($0)" }, automation.map { "\"automation\":\($0)" }]
            .compactMap { $0 }.joined(separator: ",")
        let json = """
            {"room":"\(room)","online":true,"permission":"workspace","project":{"name":"app","path":"/w/app"},
             "peers":[\(member)],"events":[{"seq":1,"who":"用户","op":"task","body":"写测试","task":1,"at":"2026-12-27 21:02:38"}],
             "tasks":[{"id":1,"title":"写测试","state":"open","owner":null,"result":null}],"cursor":1,
             "activeStudyPhase":null,"metadata":{\(metadata)}}
            """
        return try decode(json)
    }

    static func decode<Value: Decodable>(_ json: String) throws -> Value {
        try JSONDecoder().decode(Value.self, from: Data(json.utf8))
    }

    static func task(_ id: String, after deps: [String] = []) -> PlanView.Task {
        PlanView.Task(id: id, title: id, deps: deps)
    }
}
