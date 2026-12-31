import CoreGraphics

/// Places plan tasks in columns, so every edge points from a dependency to the right.
struct TaskGraphLayout: Equatable {
    struct Node: Equatable, Identifiable {
        var id: String
        /// 0 for tasks without dependencies.
        var layer: Int
        var frame: CGRect
    }

    struct Edge: Equatable {
        var from: String
        var to: String
        var start: CGPoint
        var end: CGPoint
    }

    /// The columns that the scroll buttons lead to. None at the end of the graph.
    struct Jumps: Equatable {
        var previous: Int?
        var next: Int?
    }

    static let nodeSize = CGSize(width: 188, height: 58)
    static let columnGap: CGFloat = 64
    static let rowGap: CGFloat = 16

    private(set) var nodes: [Node] = []
    private(set) var edges: [Edge] = []
    private(set) var size = CGSize.zero
    private(set) var columnCount = 0

    init(_ tasks: [PlanView.Task]) {
        let layers = Self.layers(of: tasks)
        columnCount = (layers.values.max() ?? -1) + 1
        let columns = (0..<columnCount).map { layer in tasks.filter { layers[$0.id] == layer } }
        let tallest = columns.map(\.count).max() ?? 0
        size = CGSize(
            width: Self.extent(columnCount, Self.nodeSize.width, Self.columnGap),
            height: Self.extent(tallest, Self.nodeSize.height, Self.rowGap))
        var frames: [String: CGRect] = [:]
        for (layer, column) in columns.enumerated() {
            // Shorter columns are centered, which keeps edges short.
            let top = (size.height - Self.extent(column.count, Self.nodeSize.height, Self.rowGap)) / 2
            for (row, task) in column.enumerated() {
                let origin = CGPoint(
                    x: CGFloat(layer) * (Self.nodeSize.width + Self.columnGap),
                    y: top + CGFloat(row) * (Self.nodeSize.height + Self.rowGap))
                let frame = CGRect(origin: origin, size: Self.nodeSize)
                frames[task.id] = frame
                nodes.append(Node(id: task.id, layer: layer, frame: frame))
            }
        }
        for task in tasks {
            for dependency in task.deps where dependency != task.id {
                guard let from = frames[dependency], let to = frames[task.id] else { continue }
                edges.append(
                    Edge(
                        from: dependency, to: task.id, start: CGPoint(x: from.maxX, y: from.midY),
                        end: CGPoint(x: to.minX, y: to.midY)))
            }
        }
    }

    /// `visible` is the part of the graph on screen.
    func jumps(from visible: CGRect) -> Jumps {
        let starts = (0..<columnCount).map { CGFloat($0) * (Self.nodeSize.width + Self.columnGap) }
        // One point of tolerance for rounded scroll positions.
        return Jumps(
            previous: starts.lastIndex { $0 < visible.minX - 1 },
            next: visible.maxX < size.width - 1 ? starts.firstIndex { $0 > max(0, visible.minX) + 1 } : nil)
    }

    /// Longest chain of dependencies before each task.
    static func layers(of tasks: [PlanView.Task]) -> [String: Int] {
        let byID = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var layers: [String: Int] = [:]
        var visiting: Set<String> = []
        func layer(of id: String) -> Int {
            if let known = layers[id] { return known }
            // The engine refuses cycles; the guard only keeps bad data from recursing forever.
            guard let task = byID[id], visiting.insert(id).inserted else { return -1 }
            let result = (task.deps.map(layer).max() ?? -1) + 1
            visiting.remove(id)
            layers[id] = result
            return result
        }
        for task in tasks { _ = layer(of: task.id) }
        return layers
    }

    private static func extent(_ count: Int, _ length: CGFloat, _ gap: CGFloat) -> CGFloat {
        count == 0 ? 0 : CGFloat(count) * (length + gap) - gap
    }
}
