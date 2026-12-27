import Foundation
import Testing

@testable import RoundtableMac

/// Answers each request with the JSON the test provides.
struct StubTransport: RpcTransport {
    var answer: @Sendable (_ method: String, _ params: JSONValue) async throws -> String

    func post(_ body: Data, timeout: TimeInterval) async throws -> Data {
        let request = try JSONDecoder().decode(JSONValue.self, from: body)
        return Data(try await answer(request["method"]?.text ?? "", request["params"] ?? .null).utf8)
    }
}

@Suite struct EngineTests {
    @Test func envelopes() async throws {
        let client = RpcClient(transport: StubTransport { method, _ in
            switch method {
            case "studio.rooms": #"{"ok":true,"result":{"current":"main","rooms":[{"room":"main","project":null}]}}"#
            case "plan.diff": #"{"ok":false,"error":"没有计划"}"#
            default: "<html>"
            }
        })
        #expect(try await client.rooms().rooms.count == 1)
        await #expect(throws: ServerError(message: "没有计划")) { try await client.planDiff(room: "main") }
        await #expect(throws: ServerError(message: "圆桌引擎返回了无法识别的内容")) { try await client.providers() }
    }

    @Test func oldEngineFallbacks() async throws {
        let client = RpcClient(transport: StubTransport { method, _ in #"{"ok":false,"error":"未知方法 \#(method)"}"# })
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).md")
        try "第一行\r\n第二行\n".write(to: file, atomically: true, encoding: .utf8)
        defer { try? FileManager.default.removeItem(at: file) }
        #expect(try await client.extractMaterials([file]).map(\.text) == ["第一行\n第二行"])
        #expect(try await client.presets().count == 13)
    }

    @Test func materialLimits() throws {
        let material = StudyMaterial(name: "a", text: "x", clipped: false)
        #expect(throws: UserError("材料中有重名文件")) { try MaterialReader.check(adding: [material], to: [material]) }
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).txt")
        try String(repeating: "字", count: 20_000).write(to: file, atomically: true, encoding: .utf8)
        defer { try? FileManager.default.removeItem(at: file) }
        let long = try MaterialReader.read(file)
        #expect(long.clipped && long.text.count < 16_100)
    }

    @Test func events() {
        #expect(EventStream.updatedRoom(in: #"data: {"type":"room.updated","room":"proj_1"}"#) == "proj_1")
        #expect(EventStream.updatedRoom(in: ": ping") == nil)
        #expect(EventStream.updatedRoom(in: "event: room.updated") == nil)
        #expect(EventStream.updatedRoom(in: "data: {") == nil)
    }

    @Test func ports() throws {
        #expect(EngineEnvironment.preferredPort([:]) == 4317)
        #expect(EngineEnvironment.preferredPort(["ROUNDTABLE_PORT": "5000"]) == 5000)
        #expect(EngineEnvironment.preferredPort(["ROUNDTABLE_PORT": "x"]) == 4317)
        #expect(try #require(LoopbackPort.pickFree()) > 0)
    }

    @Test func binaryPriority() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        func makeBinary(_ path: String) throws -> URL {
            let url = root.appending(path: path)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: url.path, contents: Data(), attributes: [.posixPermissions: 0o755])
            return url
        }
        func locate(_ environment: [String: String] = [:]) -> String? {
            EngineEnvironment.locateBinary(
                environment: environment, executable: root.appending(path: "App/MacOS/RoundtableMac"),
                currentDirectory: root.appending(path: "hosts/macos"))?.resolvingSymlinksInPath().path
        }
        #expect(locate() == nil)
        let debug = try makeBinary("target/debug/roundtable")
        #expect(locate() == debug.resolvingSymlinksInPath().path)
        let release = try makeBinary("target/release/roundtable")
        #expect(locate() == release.resolvingSymlinksInPath().path)
        let sibling = try makeBinary("App/MacOS/roundtable")
        #expect(locate() == sibling.resolvingSymlinksInPath().path)
        let configured = try makeBinary("custom")
        #expect(locate(["ROUNDTABLE_ENGINE_BIN": configured.path]) == configured.resolvingSymlinksInPath().path)
    }

    @Test func searchPathKeepsTheOriginalFirst() throws {
        let home = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        for folder in [".local/bin", ".nvm/versions/node/v9.0.0/bin", ".nvm/versions/node/v22.1.0/bin"] {
            try FileManager.default.createDirectory(at: home.appending(path: folder), withIntermediateDirectories: true)
        }
        defer { try? FileManager.default.removeItem(at: home) }
        let path = EngineEnvironment.childEnvironment(["PATH": "/usr/bin"], home: home)["PATH"] ?? ""
        #expect(path.hasPrefix("/usr/bin:"))
        #expect(path.contains("/.local/bin") && path.contains("v22.1.0/bin") && !path.contains("v9.0.0"))
    }
}
