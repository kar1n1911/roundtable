import Foundation

/// The JSON format teams are shared in. The bundled presets use it as well.
struct TeamFile: Codable, Hashable, Identifiable, Sendable {
    struct Member: Codable, Hashable, Sendable {
        var who: String
        var role: String
        var provider: String
        var model: String
        var effort: String
        var port: Int?

        init(who: String, role: String, provider: String, model: String, effort: String, port: Int?) {
            self.who = who
            self.role = role
            self.provider = provider
            self.model = model
            self.effort = effort
            self.port = port
        }

        init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            who = try values.decode(String.self, forKey: .who)
            role = try values.decodeIfPresent(String.self, forKey: .role) ?? ""
            provider = try values.decodeIfPresent(String.self, forKey: .provider) ?? ""
            model = try values.decodeIfPresent(String.self, forKey: .model) ?? ""
            effort = try values.decodeIfPresent(EffortMode.self, forKey: .effort)?.key ?? "auto"
            port = try values.decodeIfPresent(Int.self, forKey: .port)
        }
    }

    var version = 1
    var name: String
    var members: [Member]

    var id: String { name }

    private static let maximumLength = 60_000

    /// Checks the outline for the preview. The engine validates every field on import.
    static func parse(_ json: String) throws -> TeamFile {
        guard json.count <= maximumLength else {
            throw UserError(tr("团队配置不能超过 60000 字符", "Team configuration exceeds 60,000 characters."))
        }
        guard let team = try? JSONDecoder().decode(TeamFile.self, from: Data(json.utf8)) else {
            throw UserError(
                tr("团队 JSON 格式错误，需要 version、name 和 members", "Invalid team JSON. Include version, name and members."))
        }
        guard team.version == 1, !team.members.isEmpty else {
            throw UserError(tr("需要 version 1 和非空 members 数组", "Use version 1 and a nonempty members array."))
        }
        guard !team.name.trimmed.isEmpty else { throw UserError(tr("请填写团队名", "Enter a team name.")) }
        return team
    }

    /// Bound Orca sessions belong to one room and are left out.
    init(exporting members: [MemberRecord], name: String) throws {
        let portable = members.filter { $0.session == nil }
        guard !portable.isEmpty else { throw UserError(tr("没有可导出的独立模型成员", "No independent members to export.")) }
        self.name = name
        self.members = portable.map {
            Member(
                who: $0.who, role: $0.role, provider: $0.provider, model: $0.model,
                effort: $0.effort.key, port: $0.port)
        }
    }

    func json() throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try encoder.encode(self), as: UTF8.self)
    }

    /// Members whose name is already taken in the room.
    func conflicts(with members: [MemberRecord]) -> Set<String> {
        let taken = Set(members.map { $0.who.lowercased() })
        return Set(self.members.map(\.who).filter { taken.contains($0.lowercased()) })
    }
}
