import SwiftUI

/// What the plan is for. A goal of many pages starts with its beginning only.
struct PlanGoalView: View {
    @Environment(\.rtTheme) private var theme
    var goal: String
    @State private var isWhole = false

    var body: some View {
        let blocks = StepText.cached(goal)
        let isLong = StepPreview.isLong(blocks)
        // A sentence is a title. A goal of a paragraph is set as text.
        if isLong || goal.count > 120 || goal.contains(where: \.isNewline) || StepText.hasSteps(blocks) {
            VStack(alignment: .leading, spacing: 4) {
                StepTextView(goal, isShortened: isLong && !isWhole)
                    .font(theme.textFont(16, weight: .medium))
                    .accessibilityAddTraits(.isHeader)
                if isLong {
                    Button(isWhole ? tr("收起", "Show less") : tr("显示全部", "Show all")) { isWhole.toggle() }
                        .rtButton(.ghost)
                }
            }
            .textSelection(.enabled)
        } else {
            Heading(goal, size: 21).textSelection(.enabled)
        }
    }
}

struct PlanConstraintsView: View {
    @Environment(\.rtTheme) private var theme
    var constraints: String

    var body: some View {
        if constraints.contains(where: \.isNewline) || StepText.hasSteps(StepText.cached(constraints)) {
            VStack(alignment: .leading, spacing: 5) {
                Text(tr("约束", "Constraints")).fontWeight(.medium)
                StepTextView(constraints)
            }
            .font(theme.small)
            .foregroundStyle(theme.muted)
        } else {
            Hint(tr("约束 · \(constraints)", "Constraints · \(constraints)"))
        }
    }
}
