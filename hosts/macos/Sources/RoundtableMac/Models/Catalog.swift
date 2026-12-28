import Foundation

/// Wire types about providers, delivered changes and external tools.

struct ProviderInfo: Decodable, Hashable, Identifiable, Sendable {
    var id: String
    var label: String
    var isNativeCli: Bool
    var defaultRole: String
    var defaultEffort: EffortMode
    var company: String

    private enum CodingKeys: String, CodingKey {
        case id, label, isNativeCli, defaultRole, defaultEffort, company
    }

    init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        label = try values.decode(String.self, forKey: .label)
        isNativeCli = try values.decode(Bool.self, forKey: .isNativeCli)
        defaultRole = try values.decode(String.self, forKey: .defaultRole)
        defaultEffort = try values.decode(EffortMode.self, forKey: .defaultEffort)
        // `CompanyId::Other` arrives as `{"Other": "..."}`, the known companies as plain names.
        let value = try values.decode(JSONValue.self, forKey: .company)
        let name = value.text ?? value["Other"]?.text ?? ""
        company = name == "OpenAi" ? "OpenAI" : name
    }
}

struct ModelCatalog: Decodable, Hashable, Sendable {
    var ids: [String]
    /// Where the list came from, or why it could not be read.
    var source: String
    /// Effort tiers per model ID, when the provider reports them.
    var efforts: [String: [String]]?
}

struct PlanDiff: Decodable, Hashable, Sendable {
    struct File: Decodable, Hashable, Sendable {
        var path: String
        var added: Int
        var removed: Int
    }

    var branch: String
    /// Unified Git patch.
    var patch: String
    var files: [File]
}

/// An external tool that can load Roundtable's MCP server.
struct McpTarget: Decodable, Hashable, Identifiable, Sendable {
    var id: String
    var label: String
    var configPath: String
    var installed: Bool
}

extension ProviderInfo {
    var displayName: String {
        switch id {
        case "local": tr(label, "Local HTTP")
        case "orca-session": tr(label, "Orca session")
        default: label
        }
    }
}

extension ModelCatalog {
    var displaySource: String {
        source == "使用 CLI 默认模型或手动输入" ? tr(source, "Use the CLI default or enter a model ID.") : source
    }
}

extension WorkflowTemplate {
    // Localize a copy for display. Keep the engine's original prompt and user templates intact.
    var displayCopy: Self {
        guard builtin else { return self }
        var copy = self
        switch id {
        case "paper":
            copy.name = tr(name, "Paper review")
            copy.brief = tr(brief, "Check claims, methods and experiments.")
            copy.requirement = tr(requirement, "Paper text")
            copy.output = tr(output, "List evidence, impact and suggested changes by importance.")
        case "audit":
            copy.name = tr(name, "Project audit")
            copy.brief = tr(brief, "Audit project goals, implementation and test coverage.")
            copy.requirement = tr(requirement, "Project folder or source code")
            copy.output = tr(output, "Include severity, location and verification steps.")
        case "experiment":
            copy.name = tr(name, "Experiment design")
            copy.brief = tr(brief, "Formulate testable hypotheses.")
            copy.requirement = tr(requirement, "Optional research plan")
            copy.output = tr(output, "List baselines, variables, steps, success criteria and threats to validity.")
        case "writing":
            copy.name = tr(name, "Document writing")
            copy.brief = tr(brief, "Write a document based on the materials.")
            copy.requirement = tr(requirement, "Optional template or draft")
            copy.output = tr(output, "Deliver the complete document in Markdown.")
        default: break
        }
        return copy
    }
}
