import SwiftUI

/// What the team tried on one task, and what the reviewer suggested without objecting.
struct TaskAttemptsView: View {
    @Environment(\.rtTheme) private var theme
    var progress: PlanView.Progress
    @State private var showsNotes = true

    var body: some View {
        if !progress.notes.isEmpty {
            DisclosureGroup(tr("复核建议（不影响通过）", "Reviewer suggestions (not blocking)"), isExpanded: $showsNotes) {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(progress.notes.enumerated()), id: \.offset) { StepTextView($0.element) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 6)
            }
        }
        // One draft that passed is the normal case and says nothing new.
        if progress.attempts.count > 1 || progress.attempts.contains(where: { $0.state != "integrated" }) {
            DisclosureGroup(tr("尝试记录 · \(progress.attempts.count) 稿", "Attempts · \(progress.attempts.count)")) {
                VStack(alignment: .leading, spacing: 11) {
                    ForEach(Array(progress.attempts.enumerated()), id: \.offset) { row($0.element) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 8)
            }
        }
    }

    private func row(_ attempt: PlanView.Attempt) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                Text(tr("第 \(attempt.number) 稿", "Attempt \(attempt.number)")).monospacedDigit()
                Badge(attempt.result, attempt.state == "integrated" ? \.good : attempt.state == "failed" ? \.warn : \.neutral)
                if attempt.calls > 0 { Hint(tr("调用 \(attempt.calls) 次", "Model calls: \(attempt.calls)")) }
                if attempt.seconds >= 1 { Hint(Labels.clock(attempt.seconds)) }
            }
            if !attempt.work.text.isEmpty { Hint(attempt.work.text) }
            if !attempt.error.isEmpty { FailureText(attempt.error) }
        }
    }
}

extension PlanView.Attempt {
    var result: String { state == "failed" && !kind.isEmpty ? Labels.failure(kind) : Labels.planState(state) }
}

extension PlanView.Progress {
    /// A second or later draft is a repair, which `working` alone does not tell.
    var stateLabel: String {
        state == "working" && attempt > 1
            ? tr("修复中 · 第 \(attempt) 稿", "Repairing · attempt \(attempt)") : Labels.planState(state)
    }
}
