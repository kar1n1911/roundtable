import Foundation

/// Wire entities. They mirror `crates/rt-protocol/src/entities.rs`, field for field.

/// Name the engine records for the person at this Mac (`DEFAULT_USER_NAME`).
let userName = "用户"

enum WorkspacePermission: String, Codable, CaseIterable, Sendable {
    case read, workspace, full
}

/// Serde writes `EffortMode::Fixed(High)` as `{"fixed": "high"}` and the other modes as plain names.
enum EffortMode: Codable, Hashable, Sendable {
    case auto
    case modelDefault
    case fixed(String)

    private struct Fixed: Codable { let fixed: String }

    /// Flat form, used in pickers and in team files.
    var key: String {
        switch self {
        case .auto: "auto"
        case .modelDefault: "default"
        case .fixed(let tier): tier
        }
    }

    init(key: String) {
        switch key {
        case "auto", "": self = .auto
        case "default": self = .modelDefault
        default: self = .fixed(key)
        }
    }

    init(from decoder: any Decoder) throws {
        if let name = try? decoder.singleValueContainer().decode(String.self) {
            self.init(key: name)
        } else {
            self = .fixed(try Fixed(from: decoder).fixed)
        }
    }

    func encode(to encoder: any Encoder) throws {
        if case .fixed(let tier) = self {
            try Fixed(fixed: tier).encode(to: encoder)
        } else {
            var container = encoder.singleValueContainer()
            try container.encode(key)
        }
    }
}

struct ProjectRef: Codable, Hashable, Sendable {
    var name: String
    var path: String

    var url: URL { URL(filePath: path, directoryHint: .isDirectory) }
}

/// Configuration and live status of one seat in a room.
struct MemberRecord: Codable, Hashable, Identifiable, Sendable {
    var room: String
    var who: String
    var provider: String
    var runtime: String
    var role: String
    /// Empty when the provider's default model is used.
    var model: String
    var effort: EffortMode
    var port: Int?
    var session: String?
    var paused: Bool
    var excluded: Bool
    /// `ok`, `cooldown`, `failed` or `confirm`.
    var health: String
    var state: String
    var reason: String?
    /// Discussion turns the seat may still take for the current message.
    var credit: Int

    var id: String { who }
}

/// One entry on the room's shared timeline.
struct BoardEvent: Codable, Hashable, Identifiable, Sendable {
    var seq: Int
    var who: String
    var op: String
    var body: String
    var task: Int?
    /// UTC without a zone suffix, as SQLite stores it.
    var at: String

    var id: Int { seq }
}

/// A task on the room's board. Plan tasks are a different thing.
struct BoardTask: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var title: String
    var state: String
    var owner: String?
    var result: String?
}

/// Everything needed to draw one room.
struct RoomSnapshot: Codable, Hashable, Sendable {
    var room: String
    var online: Bool
    var permission: WorkspacePermission
    var project: ProjectRef?
    var peers: [MemberRecord]
    var events: [BoardEvent]
    var tasks: [BoardTask]
    var cursor: Int
    var activeStudyPhase: String?
    /// Read it only through `StudyView` and `PlanView`.
    var metadata: [String: JSONValue]

    var enabledMembers: [MemberRecord] { peers.filter { !$0.paused } }
}

struct RoomListEntry: Codable, Hashable, Identifiable, Sendable {
    var room: String
    var project: ProjectRef?

    var id: String { room }
}

struct RoomList: Codable, Sendable {
    var current: String
    var rooms: [RoomListEntry]
}
