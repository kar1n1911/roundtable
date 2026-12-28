import SwiftUI

/// The plan as a graph: tasks in columns, with curves from each dependency.
struct TaskDAGCanvasView: View {
    @Environment(\.rtTheme) private var theme
    var tasks: [PlanView.Task]
    var progress: [String: PlanView.Progress]
    /// Called with the chosen task's ID.
    var onSelect: (String) -> Void

    @State private var hovered: String?

    var body: some View {
        let layout = TaskGraphLayout(tasks)
        ScrollView(.horizontal) {
            ZStack(alignment: .topLeading) {
                Canvas { context, _ in
                    for edge in layout.edges { draw(edge, in: &context) }
                }
                .accessibilityHidden(true)
                ForEach(layout.nodes) { node in
                    if let task = tasks.first(where: { $0.id == node.id }) {
                        TaskNode(task: task, state: progress[task.id]?.state, isActive: hovered == task.id) {
                            onSelect(task.id)
                        }
                        .onHover { hovered = $0 ? task.id : nil }
                        .frame(width: node.frame.width, height: node.frame.height)
                        .offset(x: node.frame.minX, y: node.frame.minY)
                    }
                }
            }
            .frame(width: layout.size.width, height: layout.size.height)
            .padding(2)
        }
    }

    private func draw(_ edge: TaskGraphLayout.Edge, in context: inout GraphicsContext) {
        let isHighlighted = hovered == edge.from || hovered == edge.to
        let isDone = progress[edge.from]?.isFinished == true
        let color = isHighlighted ? theme.accent : isDone ? theme.good.ink.opacity(0.7) : theme.muted.opacity(0.5)
        let arrow: CGFloat = 7
        let tip = edge.end
        let end = CGPoint(x: tip.x - arrow, y: tip.y)
        let bend = max(24, (end.x - edge.start.x) / 2)
        var curve = Path()
        curve.move(to: edge.start)
        curve.addCurve(
            to: end, control1: CGPoint(x: edge.start.x + bend, y: edge.start.y),
            control2: CGPoint(x: end.x - bend, y: end.y))
        context.stroke(curve, with: .color(color), lineWidth: isHighlighted ? 2 : 1.4)
        var head = Path()
        head.move(to: tip)
        head.addLine(to: CGPoint(x: end.x, y: end.y - arrow / 2))
        head.addLine(to: CGPoint(x: end.x, y: end.y + arrow / 2))
        head.closeSubpath()
        context.fill(head, with: .color(color))
    }
}

/// Color of a plan task's state.
func taskTone(_ state: String?) -> KeyPath<ThemePalette, Tone> {
    switch state {
    case "integrated", "approved": \.good
    case "blocked": \.warn
    case nil, "", "pending", "waiting", "dropped", "replaced": \.neutral
    default: \.info
    }
}

private struct TaskNode: View {
    @Environment(\.rtTheme) private var theme
    var task: PlanView.Task
    var state: String?
    var isActive: Bool
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: theme.cardRadius * 0.8, style: .continuous)
        let tone = theme[keyPath: taskTone(state)]
        Button(action: action) {
            HStack(spacing: 9) {
                Capsule().fill(tone.ink).frame(width: 3)
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(task.id).font(theme.mono).lineLimit(1)
                        Spacer(minLength: 2)
                        if let state, !state.isEmpty { Text(Labels.planState(state)).font(theme.textFont(10.5)) }
                    }
                    .foregroundStyle(state == nil ? theme.muted : tone.ink)
                    Text(task.title).lineLimit(1)
                }
            }
            .padding(9)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(theme.surface, in: shape)
            .overlay(shape.strokeBorder(isActive ? theme.accent : theme.line))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .help(task.title)
    }
}
