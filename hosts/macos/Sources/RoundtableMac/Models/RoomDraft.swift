import Foundation

/// A problem the user can fix, with a message to show as it is.
struct UserError: LocalizedError, Equatable {
    var message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

/// Everything typed, attached or left out in one room that has not been sent yet.
struct RoomDraft: Hashable, Sendable {
    /// The composer changes the waiting code plan instead of starting a run.
    var editingPlan = false
    var controlGoal = ""
    /// Questions and changes by stage, so that looking at another stage loses nothing.
    var stageTexts: [String: String] = [:]
    var files: [Attachment] = []
    /// Connected models that stay out of the next run. A model connected later takes part.
    var leftOut: Set<String> = []
    var goal = ""
    var change = ""
    /// Goes with either way to continue a plan that did not pass.
    var blockedNote = ""
}

extension RoomListEntry {
    static let ideaRoom = "main"

    var title: String { project?.name ?? (room == Self.ideaRoom ? tr("新想法", "New Idea") : room) }

    /// Order of the sidebar and of Command 1 to 9. The room for ideas is no project.
    static func projects(_ rooms: [Self]) -> [Self] {
        rooms.filter { $0.room != ideaRoom && $0.project != nil }
    }
}
