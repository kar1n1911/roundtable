import SwiftUI

/// One line under the task heading: how the work of the plan is split between the members.
struct WorkloadLine: View {
    @Environment(\.rtTheme) private var theme
    var plan: PlanView

    var body: some View {
        if let text = plan.workload.text {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(PlanWorkload.label(status: plan.status)).fontWeight(.medium).foregroundStyle(theme.ink).fixedSize()
                Text(text).monospacedDigit().foregroundStyle(theme.muted).fixedSize(horizontal: false, vertical: true)
            }
            .font(theme.small)
            .frame(maxWidth: .infinity, alignment: .leading)
            .help(plan.workload.hint)
            .accessibilityElement(children: .combine)
        }
    }
}
