import SwiftUI

/// Lines up views from the left and wraps them like words.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    /// Every layout pass asks several times, so the sizes and the last arrangement are kept.
    struct Cache {
        var sizes: [CGSize]
        var rows: FlowRows?
    }

    func makeCache(subviews: Subviews) -> Cache {
        Cache(sizes: subviews.map { $0.sizeThatFits(.unspecified) })
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) -> CGSize {
        rows(subviews, width: proposal.width ?? .infinity, cache: &cache).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) {
        var y = bounds.minY
        for row in rows(subviews, width: bounds.width, cache: &cache).rows {
            var x = bounds.minX
            for (index, size) in row.items {
                let position = CGPoint(x: x, y: y + (row.height - size.height) / 2)
                subviews[index].place(at: position, proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private func rows(_ subviews: Subviews, width: CGFloat, cache: inout Cache) -> FlowRows {
        if let known = cache.rows, known.width == width, known.spacing == spacing { return known }
        let rows = FlowRows(cache.sizes, width: width, spacing: spacing) { index in
            subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil))
        }
        cache.rows = rows
        return rows
    }
}

/// The arrangement of views in lines of one width.
struct FlowRows {
    struct Row {
        var items: [(index: Int, size: CGSize)] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    /// Stacks ask for the size at no width to learn how far a view can shrink. Nothing is readable there,
    /// so nothing is measured again.
    static let narrowest: CGFloat = 24

    let width: CGFloat
    let spacing: CGFloat
    private(set) var rows: [Row] = []

    /// `fit` measures a view that is wider than a line. It gets the full line and may truncate.
    init(_ sizes: [CGSize], width: CGFloat, spacing: CGFloat, fit: (Int) -> CGSize) {
        self.width = width
        self.spacing = spacing
        for (index, ideal) in sizes.enumerated() {
            var size = ideal
            if size.width > width {
                size = width < Self.narrowest ? CGSize(width: max(0, width), height: ideal.height) : fit(index)
            }
            if let last = rows.last, last.width + spacing + size.width <= width {
                rows[rows.count - 1].width += spacing + size.width
            } else {
                rows.append(Row(width: size.width))
            }
            rows[rows.count - 1].items.append((index, size))
            rows[rows.count - 1].height = max(rows[rows.count - 1].height, size.height)
        }
    }

    var size: CGSize {
        CGSize(
            width: rows.map(\.width).max() ?? 0,
            height: rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(0, rows.count - 1)))
    }
}
