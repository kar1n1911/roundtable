import SwiftUI

enum Evidence: Hashable {
    case charter, proposal(String), rfc, work(String), result
}

enum ControlGraph {
    // Layer by the longest dependency chain, independent of server ordering.
    static func layers(_ items: [WorkItem]) -> [[WorkItem]] {
        var pending = items
        var done = Set<String>()
        var layers: [[WorkItem]] = []
        while !pending.isEmpty {
            let ready = pending.filter { done.isSuperset(of: $0.spec.deps) }
            guard !ready.isEmpty else { return layers + [pending] }
            layers.append(ready)
            done.formUnion(ready.map(\.id))
            pending.removeAll { done.contains($0.id) }
        }
        return layers
    }
}

struct ConvergenceFlowCanvas: View {
    @Environment(\.rtTheme) private var theme
    let run: RunSnapshot
    var selection: Evidence?
    /// With these sizes a run of six steps fits into the default window.
    private static let gap: CGFloat = 34
    var onSelect: (Evidence) -> Void
    @State private var viewport: CGFloat = 0

    private struct Node: Identifiable {
        let id: Evidence
        let title: String
        let detail: String
        let color: Color
        var badge: String?
        var inputs: [Evidence] = []
        var consults: [Evidence] = []
    }

    private func accent(_ peer: String) -> Color {
        switch run.nodes.first(where: { $0.id == peer })?.spec.company {
        case "anthropic": .orange
        case "openai": .teal
        case "google": .blue
        default: theme.accent
        }
    }

    private var columns: [[Node]] {
        let start = Node(id: .charter, title: tr("目标", "Charter"), detail: run.charter.spec.title, color: theme.accent)
        let proposals = run.proposals.map {
            Node(id: .proposal($0.id), title: $0.spec.peer, detail: controlLabel($0.status.phase),
                 color: accent($0.spec.peer), inputs: [.charter])
        }
        let count = run.rfc.status.disputesResolved.count
        let rfc = Node(id: .rfc, title: tr("统一契约", "Shared RFC"),
                       detail: controlLabel(run.rfc.status.phase),
                       color: theme.warn.ink, badge: count > 0 ? tr("裁决 \(count)", "\(count) resolved") : nil, inputs: proposals.isEmpty ? [.charter] : proposals.map(\.id))
        let layers = ControlGraph.layers(run.workItems).map { $0.map(workNode) }
        let ids = run.workItems.flatMap(\.spec.deps)
        let leaves = run.workItems.filter { !ids.contains($0.id) }.map { Evidence.work($0.id) }
        let final = Node(id: .result, title: tr("统一成果", "Unified result"), detail: controlLabel(run.delivery.status.phase),
                         color: theme.good.ink, inputs: leaves.isEmpty ? [.rfc] : leaves)
        return [[start], proposals, [rfc]] + layers + [[final]]
    }

    private func workNode(_ item: WorkItem) -> Node {
        let s = item.status
        let people = [s.claimedBy, s.reviewer].compactMap { $0 }.joined(separator: " → ")
        let version = s.attempts.count > 1 ? "v1→v2" : nil
        return Node(id: .work(item.id), title: item.spec.title,
                    detail: people.isEmpty ? controlLabel(s.phase) : people,
                    color: accent(s.claimedBy ?? ""), badge: version, inputs: item.spec.deps.isEmpty ? [.rfc] : item.spec.deps.map(Evidence.work),
                    consults: s.consults.map { .work($0.toWorkItem) })
    }

    var body: some View {
        let groups = columns
        let width: CGFloat = 162 + theme.scaleDelta * 6
        let height: CGFloat = 90 + theme.scaleDelta * 4
        let rows = groups.map(\.count).max() ?? 1
        let positions = groups.enumerated().flatMap { column, nodes in
            nodes.enumerated().map { row, node in
                let y = (CGFloat(row) + CGFloat(rows - nodes.count + 1) / 2) * (height + 12)
                return (node.id, CGPoint(x: 8 + width / 2 + CGFloat(column) * (width + Self.gap), y: y))
            }
        }
        let centers = Dictionary(positions, uniquingKeysWith: { first, _ in first })
        let nodes = groups.flatMap { $0 }
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                ZStack(alignment: .topLeading) {
                    Canvas { context, _ in
                        for node in nodes {
                            guard let end = centers[node.id] else { continue }
                            for dashed in [false, true] {
                                for input in dashed ? node.consults : node.inputs {
                                    guard let start = centers[input] else { continue }
                                    let lift: CGFloat = dashed ? -height / 3 : 0
                                    let a = CGPoint(x: start.x + width / 2, y: start.y + lift / 2)
                                    let b = CGPoint(x: end.x - width / 2, y: end.y + lift / 2)
                                    var path = Path()
                                    path.move(to: a)
                                    path.addCurve(to: b, control1: CGPoint(x: a.x + 20, y: a.y + lift),
                                                  control2: CGPoint(x: b.x - 20, y: b.y + lift))
                                    context.stroke(path, with: .color(dashed ? theme.accent : theme.muted.opacity(0.65)),
                                                   style: StrokeStyle(lineWidth: 1.6, dash: dashed ? [4, 3] : []))
                                }
                            }
                        }
                    }
                    ForEach(nodes) { node in
                        Button { onSelect(node.id) } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                HStack(spacing: 5) {
                                    Circle().fill(node.color).frame(width: 8, height: 8)
                                    Text(node.title).fontWeight(.semibold).lineLimit(1)
                                }
                                Text(node.detail).font(theme.small).foregroundStyle(theme.muted)
                                    .lineLimit(node.badge == nil ? 2 : 1)
                                if let badge = node.badge { Badge(badge, \.info) }
                            }
                            .frame(width: width - 18, height: height - 18, alignment: .leading)
                            .card(padding: 9)
                            .overlay(RoundedRectangle(cornerRadius: theme.cardRadius)
                                .stroke(selection == node.id ? theme.accent : .clear, lineWidth: 2))
                        }
                        .buttonStyle(.plain)
                        .frame(width: width, height: height)
                        .help(node.title + " · " + node.detail)
                        .accessibilityAddTraits(selection == node.id ? .isSelected : [])
                        // Before the position, which makes a view as large as the whole canvas.
                        .id(node.id)
                        .position(centers[node.id] ?? .zero)
                    }
                }
                .frame(width: CGFloat(groups.count) * (width + Self.gap) - Self.gap + 16, height: CGFloat(rows) * (height + 12))
                // Centered with room to spare, scrolled without.
                .frame(minWidth: viewport)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { viewport = $0 }
            .task(id: selection) {
                guard let selection else { return }
                // Again once the stage has opened beside the flow and made it narrower.
                for delay in [0, 350] {
                    try? await Task.sleep(for: .milliseconds(delay))
                    if Task.isCancelled { return }
                    withAnimation { reader.scrollTo(selection, anchor: .center) }
                }
            }
            // A finished run is looked at from its start.
            .onChange(of: run.running) { if !run.running { reader.scrollTo(Evidence.charter, anchor: .leading) } }
        }
    }
}
