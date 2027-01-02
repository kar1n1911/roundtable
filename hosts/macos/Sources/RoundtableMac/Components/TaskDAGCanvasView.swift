import SwiftUI

/// The plan as a graph: tasks in columns, with curves from each dependency. A wide graph scrolls sideways.
struct TaskDAGCanvasView: View {
    /// The graph and the task cards share a page, so its nodes need identifiers of their own.
    /// That includes the ones of `ForEach`: a card that is not laid out yet would lose to a node with its ID.
    fileprivate enum Place: Hashable { case node(String), column(Int) }

    private static let padding: CGFloat = 12

    @Environment(\.rtTheme) private var theme
    var tasks: [PlanView.Task]
    var progress: [String: PlanView.Progress]
    var selectedID: String?
    /// Called with the chosen task's ID.
    var onSelect: (String) -> Void

    @State private var hovered: String?
    /// Kept instead of the width itself, which changes with every step of a window resize.
    @State private var isWide = false
    @State private var jumps = TaskGraphLayout.Jumps()

    var body: some View {
        let layout = TaskGraphLayout(tasks)
        ScrollViewReader { reader in
            VStack(alignment: .leading, spacing: 0) {
                if isWide { jumpBar(reader) }
                // The wheel keeps scrolling the page. Swipes, Shift and the buttons scroll the graph.
                ScrollView(.horizontal, showsIndicators: true) {
                    graph(layout)
                        .onGeometryChange(for: TaskGraphLayout.Jumps.self) { [layout] geometry in
                            geometry.bounds(of: .scrollView).map(layout.jumps) ?? .init()
                        } action: { jumps = $0 }
                        .padding(Self.padding)
                }
                .onGeometryChange(for: Bool.self) { [width = layout.size.width + 2 * Self.padding] geometry in
                    geometry.size.width < width
                } action: { isWide = $0 }
            }
            .background(theme.raised.opacity(0.5), in: .rect(cornerRadius: theme.cardRadius))
            .overlay(RoundedRectangle(cornerRadius: theme.cardRadius).strokeBorder(theme.line).allowsHitTesting(false))
            .onChange(of: selectedID) { _, id in
                if let id { withAnimation { reader.scrollTo(Place.node(id)) } }
            }
        }
    }

    private func jumpBar(_ reader: ScrollViewProxy) -> some View {
        HStack(spacing: 2) {
            Spacer()
            jumpButton(tr("向左一列", "Previous column"), "chevron.left", jumps.previous, reader)
            jumpButton(tr("向右一列", "Next column"), "chevron.right", jumps.next, reader)
        }
        .padding([.top, .horizontal], 6)
    }

    private func jumpButton(_ label: String, _ symbol: String, _ column: Int?, _ reader: ScrollViewProxy) -> some View {
        Button(label, systemImage: symbol) {
            if let column { withAnimation { reader.scrollTo(Place.column(column), anchor: .leading) } }
        }
        .labelStyle(.iconOnly)
        .buttonStyle(RTButtonStyle(kind: .ghost))
        .disabled(column == nil)
        .help(label)
    }

    private func graph(_ layout: TaskGraphLayout) -> some View {
        let byID = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return ZStack(alignment: .topLeading) {
            HStack(spacing: TaskGraphLayout.columnGap) {
                ForEach(0..<layout.columnCount, id: \.self) { column in
                    Color.clear.frame(width: TaskGraphLayout.nodeSize.width).id(Place.column(column))
                }
            }
            .accessibilityHidden(true)
            Canvas { context, _ in
                // The highlighted curves lie on top.
                for isActive in [false, true] {
                    for edge in layout.edges where isHighlighted(edge) == isActive { draw(edge, in: &context) }
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            ForEach(layout.nodes, id: \.place) { node in
                if let task = byID[node.id] {
                    TaskNode(
                        task: task, progress: progress[task.id], isHovered: hovered == task.id,
                        isSelected: selectedID == task.id
                    ) { onSelect(task.id) }
                    .frame(width: node.frame.width, height: node.frame.height)
                    .onHover { isHovering in
                        if isHovering { hovered = task.id } else if hovered == task.id { hovered = nil }
                    }
                    // Before the position, which makes a view as large as the whole canvas.
                    .id(Place.node(node.id))
                    .position(x: node.frame.midX, y: node.frame.midY)
                }
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
    }

    private func isHighlighted(_ edge: TaskGraphLayout.Edge) -> Bool {
        guard let active = hovered ?? selectedID else { return false }
        return active == edge.from || active == edge.to
    }

    private func draw(_ edge: TaskGraphLayout.Edge, in context: inout GraphicsContext) {
        let isHighlighted = isHighlighted(edge)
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

extension TaskGraphLayout.Node {
    fileprivate var place: TaskDAGCanvasView.Place { .node(id) }
}

/// Color of a plan task's state.
func taskTone(_ state: String?) -> KeyPath<ThemePalette, Tone> {
    switch state {
    case "integrated", "approved": \.good
    case "blocked": \.warn
    case nil, "", "pending", "waiting", "waiting_dependency", "interrupted", "dropped", "replaced": \.neutral
    default: \.info
    }
}

private struct TaskNode: View {
    @Environment(\.rtTheme) private var theme
    var task: PlanView.Task
    var progress: PlanView.Progress?
    var isHovered: Bool
    var isSelected: Bool
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: theme.cardRadius * 0.8, style: .continuous)
        let state = progress?.state
        let tone = theme[keyPath: taskTone(state)]
        Button(action: action) {
            HStack(spacing: 9) {
                Capsule().fill(tone.ink).frame(width: 3)
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(task.id).font(theme.mono).lineLimit(1)
                        Spacer(minLength: 2)
                        if let progress, !progress.state.isEmpty {
                            Text(progress.stateLabel).font(theme.textFont(10.5)).lineLimit(1)
                        }
                    }
                    .foregroundStyle(state == nil ? theme.muted : tone.ink)
                    Text(task.title).lineLimit(1)
                }
            }
            .padding(9)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(theme.accent.opacity(isSelected ? 0.1 : 0), in: shape)
            .background(theme.surface, in: shape)
            .overlay(shape.strokeBorder(isSelected || isHovered ? theme.accent : theme.line, lineWidth: isSelected ? 2 : 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .help(task.title)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
