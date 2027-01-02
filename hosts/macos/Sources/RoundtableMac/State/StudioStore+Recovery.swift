import Foundation

/// The two ways on after work did not pass: fix only that, or write everything again.
extension StudioStore {
    /// Keeps the integrated tasks. The engine hands the last objections and the note to worker and reviewer.
    func retryBlockedTasks() async throws {
        let room = room
        let note = draft.blockedNote.trimmed
        try await execute(.plan(.decide(room: room, taskID: "*", choice: .retry, note: note, auto: automation.isEnabled)))
        clearSent(\.blockedNote, note, in: room)
    }

    /// Unlike a change to a waiting draft, this needs no words: the engine knows what went wrong.
    func rewritePlan() async throws {
        guard let project else { throw UserError(tr("计划需要一个 Git 项目", "Plans require a Git project.")) }
        let room = room
        let note = draft.blockedNote.trimmed
        let command = PlanCommand.reviseDraft(
            room: room, repo: project.path, change: note, auto: automation.isEnabled)
        if try await runDraft(command, in: room) { clearSent(\.blockedNote, note, in: room) }
    }

    /// Starts a new run. Attached files belong to the composer and stay there.
    func recover(_ run: RunSnapshot, _ scope: RecoveryScope) async throws {
        let stage = run.recoveryTarget(scope)
        try await submitControl(.revise(stage), text: draft.stageTexts[stage.draftKey] ?? "", withFiles: false)
    }
}
