import Foundation

enum SettingsTab: CaseIterable { case providers, appearance, seats, engine, mcp }

struct ProviderStatus: Decodable, Identifiable, Equatable, Sendable {
    let id, label, company, kind: String
    let isCustom: Bool
    let args, customModels: [String]
    let promptMode: String
    let apiKeyEnv: String?
    let enabled: Bool
    let state: String
    let installed, authenticated: Bool
    let binaryPath, version, authMethod, account, expiresAt, endpoint: String?
    let hasApiKey: Bool
    let maskedApiKey: String?
    let defaultModel: String
    let models, disabledModels: [String]
    let loginCommand: String?
    let installHint: String
    let diagnostic: String?

    var connected: Bool { state == "connected" }
    var stateLabel: String {
        switch state {
        case "connected": tr("已连接", "Connected")
        case "needs_auth": tr("待登录", "Sign-in Required")
        case "not_installed": tr("未安装", "Not Installed")
        case "disabled": tr("已停用", "Disabled")
        default: tr("未连通", "Unreachable")
        }
    }

    static func connectionLabel(_ statuses: [Self]) -> String {
        let active = statuses.filter(\.connected)
        switch active.count {
        case 0: return tr("未连接 CLI", "Connect CLI")
        case 1...2:
            let names = ["claude": "Claude", "codex": "Codex", "agy": "Gemini", "chatgpt": "ChatGPT", "local": "Local"]
            return active.map { names[$0.id] ?? $0.label }.joined(separator: " · ")
        default: return tr("\(active.count) CLI 已连接", "\(active.count) Connected")
        }
    }
}

struct ConfigureProviderParams: Encodable, Sendable {
    let id: String
    var enabled: Bool?
    var binaryPath, defaultModel, baseUrl, apiKey: String?
    var clearApiKey: Bool?
    var disabledModels: [String]?
    var custom: Bool?
    var label, company, kind: String?
    var args: [String]?
    var promptMode, apiKeyEnv: String?
    var customModels: [String]?
}

struct ProviderTestResult: Decodable, Sendable {
    let ok: Bool
    let latencyMs: UInt64
    let model, reply: String
    let error: String?
}
