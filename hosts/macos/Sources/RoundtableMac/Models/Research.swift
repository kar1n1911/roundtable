import Foundation

/// Wire types of research rounds and workflows.

enum ContinuationKind: String, Codable, CaseIterable, Sendable {
    case ask, experiment, review, revise
}

/// The published stage a follow-up round starts from.
struct ContinuationSource: Codable, Hashable, Sendable {
    var round: String
    var phase: String
    var kind: ContinuationKind
}

enum WorkflowMode: String, Codable, CaseIterable, Sendable {
    case auto, full, quick
}

/// Reusable workflow. No participants and budget 0 mean "let Roundtable choose".
struct WorkflowTemplate: Codable, Hashable, Identifiable, Sendable {
    var id = ""
    var builtin = false
    var name = ""
    var brief = ""
    var requirement = ""
    var minFiles = 0
    var mode = WorkflowMode.auto
    var output = ""
    var participants: [String] = []
    var budget = 0
    var recover = true
}

/// Plain text extracted from an attached file.
struct StudyMaterial: Codable, Hashable, Sendable {
    var name: String
    var text: String
    var clipped: Bool
}

struct PublishedDocument: Codable, Hashable, Identifiable, Sendable {
    var label: String
    var who: String
    var body: String

    var id: String { label }
}

struct StudyHistoryItem: Codable, Hashable, Identifiable, Sendable {
    var round: String
    var question: String
    var phases: [String]
    var source: ContinuationSource?

    var id: String { round }
}
