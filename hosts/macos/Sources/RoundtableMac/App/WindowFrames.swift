import Foundation

/// Where the main window goes when it stops being maximized. Pure geometry.
enum WindowFrames {
    static let standard = CGSize(width: 1360, height: 860)

    /// Rounding and the tiling of the system can leave a point or two at the edges.
    static func fills(_ frame: CGRect, _ visible: CGRect, tolerance: CGFloat = 2) -> Bool {
        abs(frame.minX - visible.minX) <= tolerance && abs(frame.maxX - visible.maxX) <= tolerance
            && abs(frame.minY - visible.minY) <= tolerance && abs(frame.maxY - visible.maxY) <= tolerance
    }

    /// The remembered frame when it still suits this screen, otherwise a centered one.
    /// It never fills the screen, because zooming back would then change nothing.
    static func normal(saved: CGRect?, in visible: CGRect) -> CGRect {
        if let saved, !saved.isEmpty, visible.contains(saved), !fills(saved, visible) { return saved }
        let wanted = saved.map(\.size).flatMap { $0.width > 0 && $0.height > 0 ? $0 : nil } ?? standard
        let size = CGSize(width: min(wanted.width, visible.width), height: min(wanted.height, visible.height))
        let frame = centered(size, in: visible)
        guard fills(frame, visible) else { return frame }
        return centered(CGSize(width: visible.width * 0.85, height: visible.height * 0.85), in: visible)
    }

    private static func centered(_ size: CGSize, in area: CGRect) -> CGRect {
        CGRect(
            x: (area.midX - size.width / 2).rounded(), y: (area.midY - size.height / 2).rounded(),
            width: size.width.rounded(), height: size.height.rounded())
    }
}
