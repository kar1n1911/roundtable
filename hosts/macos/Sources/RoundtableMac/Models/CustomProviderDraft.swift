import Foundation

struct CustomProviderDraft: Equatable {
    var name = ""
    var vendor = ""
    var models = ""
    var arguments = ""
    var mode = "stdin"
    var environment = ""

    init() {}

    init(_ status: ProviderStatus) {
        name = status.label
        vendor = status.company
        models = status.customModels.joined(separator: ", ")
        arguments = Self.format(status.args)
        mode = status.promptMode
        environment = status.apiKeyEnv ?? ""
    }

    static func slug(_ name: String, taken: Set<String>) -> String {
        let value = name.lowercased().replacingOccurrences(of: "[^a-z0-9_-]+", with: "-", options: .regularExpression)
        let base = String(value.prefix(32)).trimmingCharacters(in: CharacterSet(charactersIn: "-_"))
        let root = base.count < 2 ? "custom" : base
        var id = root
        var index = 2
        while taken.contains(id) {
            let suffix = "-\(index)"
            id = String(root.prefix(32 - suffix.count)) + suffix
            index += 1
        }
        return id
    }

    static func parseModels(_ text: String) -> [String] {
        var seen = Set<String>()
        return text.split { ",，、".contains($0) || $0.isNewline }
            .map { String($0).trimmed }.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    // Match the React editor. Backslashes are literal, adjacent quoted segments share a token.
    static func parseArgs(_ text: String) throws -> [String] {
        var result: [String] = []
        var quote: Character?
        var token: String?
        for c in text {
            if let delimiter = quote {
                if c == delimiter { quote = nil } else { token?.append(c) }
            } else if c == "'" || c == "\"" {
                quote = c
                token = token ?? ""
            } else if c.isWhitespace {
                if let token { result.append(token) }
                token = nil
            } else {
                if token == nil { token = "" }
                token?.append(c)
            }
        }
        if quote != nil { throw UserError(tr("参数中的引号未闭合", "Close the unmatched quote in Arguments.")) }
        if let token { result.append(token) }
        return result
    }

    static func format(_ args: [String]) -> String {
        args.map { value in
            if !value.isEmpty && !value.contains(where: { $0.isWhitespace || $0 == "'" || $0 == "\"" }) { return value }
            return "\"" + value.replacingOccurrences(of: "\"", with: "\"'\"'\"") + "\""
        }.joined(separator: " ")
    }

    func apply(to params: inout ConfigureProviderParams, cli: Bool) throws {
        params.label = name.trimmed
        params.company = vendor.trimmed.isEmpty ? name.trimmed : vendor.trimmed
        params.customModels = Self.parseModels(models)
        if cli {
            if params.apiKey != nil && environment.trimmed.isEmpty {
                throw UserError(tr("请填写用于传递密钥的环境变量名", "Enter an environment variable for the API key."))
            }
            params.args = try Self.parseArgs(arguments)
            params.promptMode = mode
            params.apiKeyEnv = environment.trimmed
        }
    }
}
