import Foundation
import Testing

@testable import RoundtableMac

@Suite struct ProviderTests {
    private func provider(_ id: String, _ state: String = "connected") throws -> ProviderStatus {
        let json = #"""
        {"id":"\#(id)","label":"CLI","company":"OpenAI","kind":"cli","enabled":true,
         "state":"\#(state)","installed":true,"authenticated":true,"binaryPath":null,
         "version":"1.0","authMethod":"ChatGPT","account":null,"expiresAt":null,"endpoint":null,
         "hasApiKey":true,"maskedApiKey":"sk-••••abcd","defaultModel":"model",
         "models":["model","other"],"disabledModels":["other"],"loginCommand":"codex login",
         "installHint":"npm install -g @openai/codex","diagnostic":null}
        """#
        return try JSONDecoder().decode(ProviderStatus.self, from: Data(json.utf8))
    }

    @Test func statusAndConnectionLabels() throws {
        let a = try provider("claude")
        let b = try provider("codex")
        let c = try provider("agy")
        let offline = try provider("local", "unreachable")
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
        #expect(SettingsTab.allCases == [.providers, .appearance, .engine, .mcp])
        #expect(store.selectedSettingsTab == .providers)
        store.selectedSettingsTab = .engine
        #expect(store.selectedSettingsTab == .engine)
    }
}
