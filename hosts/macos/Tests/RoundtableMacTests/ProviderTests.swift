import Foundation
import Testing

@testable import RoundtableMac

@Suite struct ProviderTests {
    static func provider(_ id: String, _ state: String = "connected", kind: String = "cli", custom: Bool = false) throws -> ProviderStatus {
        let json = #"""
        {"id":"\#(id)","label":"CLI","company":"OpenAI","kind":"\#(kind)","enabled":true,
         "isCustom":\#(custom),"args":\#(custom && kind == "cli" ? #"["run","-m","{model}"]"# : "[]"),
         "customModels":["extra"],"promptMode":"arg","apiKeyEnv":"MY_KEY",
         "state":"\#(state)","installed":true,"authenticated":true,"binaryPath":null,
         "version":"1.0","authMethod":"ChatGPT","account":null,"expiresAt":null,"endpoint":null,
         "hasApiKey":true,"maskedApiKey":"sk-••••abcd","defaultModel":"model",
         "models":["model","other"],"disabledModels":["other"],"loginCommand":"codex login",
         "installHint":"npm install -g @openai/codex","diagnostic":null}
        """#
        return try JSONDecoder().decode(ProviderStatus.self, from: Data(json.utf8))
    }

    @Test func customProviders() throws {
        let http = try Self.provider("gateway", kind: "http", custom: true)
        #expect(http.isCustom && http.kind == "http" && http.customModels == ["extra"])
        var params = ConfigureProviderParams(id: http.id)
        try CustomProviderDraft(http).apply(to: &params, cli: false)
        #expect(params.customModels == ["extra"] && params.args == nil)
        let cli = try Self.provider("opencode", custom: true)
        #expect(cli.isCustom && cli.args == ["run", "-m", "{model}"])
        #expect(cli.apiKeyEnv == "MY_KEY" && cli.promptMode == "arg")
        var edit = ConfigureProviderParams(id: cli.id)
        try CustomProviderDraft(cli).apply(to: &edit, cli: true)
        #expect(edit.args == cli.args && edit.apiKeyEnv == cli.apiKeyEnv)
    }

    @Test func templatesAndIDs() throws {
        typealias Draft = CustomProviderDraft
        #expect(Draft.slug("My Tool!", taken: ["my-tool"]) == "my-tool-2")
        #expect(Draft.slug("本地", taken: []) == "custom")
        #expect(Draft.parseModels("a, b，a、c\n d,") == ["a", "b", "c", "d"])
        let args = ["run", "a b", "{model}", "{prompt}", "", "a'b\"c", "a\\b"]
        #expect(try Draft.parseArgs(Draft.format(args)) == args)
        #expect(try Draft.parseArgs("run 'hello world' --model={model}") == ["run", "hello world", "--model={model}"])
        #expect(throws: UserError.self) { try Draft.parseArgs("run 'unclosed") }
    }

    @Test func statusAndConnectionLabels() throws {
        let a = try Self.provider("claude")
        let b = try Self.provider("codex")
        let c = try Self.provider("agy")
        let offline = try Self.provider("local", "unreachable")
        #expect(b.maskedApiKey == "sk-••••abcd")
        #expect(b.disabledModels == ["other"])
        #expect(b.binaryPath == nil)
        L10n.$override.withValue(.en) {
            #expect(ProviderStatus.connectionLabel([offline]) == "Connect CLI")
            #expect(ProviderStatus.connectionLabel([a]) == "Claude")
            #expect(ProviderStatus.connectionLabel([a, offline, b]) == "Claude · Codex")
            #expect(ProviderStatus.connectionLabel([a, b, c]) == "3 Connected")
        }
        L10n.$override.withValue(.zh) {
            #expect(ProviderStatus.connectionLabel([a, b, c]) == "3 CLI 已连接")
        }
    }

    @Test func testReplyAndPartialUpdate() throws {
        let data = Data(#"{"ok":true,"latencyMs":120,"model":"m","reply":"OK","error":null}"#.utf8)
        let result = try JSONDecoder().decode(ProviderTestResult.self, from: data)
        #expect(result.ok && result.latencyMs == 120 && result.reply == "OK")
        let failure = Data(#"{"ok":false,"latencyMs":2,"model":"","reply":"","error":"offline"}"#.utf8)
        let failed = try JSONDecoder().decode(ProviderTestResult.self, from: failure)
        #expect(!failed.ok && failed.error == "offline")
        let params = ConfigureProviderParams(id: "agy", binaryPath: "", clearApiKey: true)
        let encoded = try JSONEncoder().encode(params)
        let json = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        #expect(json["clearApiKey"] as? Bool == true)
        #expect(json["binaryPath"] as? String == "")
        #expect(json["apiKey"] == nil)
    }

    @MainActor @Test func selectedSettingsTab() {
        let store = StudioStore(supervisor: DaemonSupervisor(port: 1, binary: nil))
        #expect(SettingsTab.allCases == [.providers, .appearance, .seats, .engine, .mcp])
        #expect(store.selectedSettingsTab == .providers)
        store.selectedSettingsTab = .engine
        #expect(store.selectedSettingsTab == .engine)
    }
}
