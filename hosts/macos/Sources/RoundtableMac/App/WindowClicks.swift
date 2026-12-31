import AppKit

/// AppKit may start a transition before the frame or style mask changes.
struct WindowClick {
    let point: CGPoint
    let time: TimeInterval
    let frame: CGRect
    let transition: Int

    func stillUnhandled(frame: CGRect, transition: Int) -> Bool {
        self.frame == frame && self.transition == transition
    }

    func greenAction(on release: WindowClick, in rect: CGRect, option: Bool) -> GreenAction? {
        let duration = release.time - time
        guard duration >= 0, duration <= 0.55,
            rect.contains(point), rect.contains(release.point),
            TitleBarBehavior.withinClickSlop(from: point, to: release.point),
            stillUnhandled(frame: release.frame, transition: release.transition)
        else { return nil }
        return option ? .zoom : .fullScreen
    }

    enum GreenAction { case zoom, fullScreen }
}

/// A zero-distance window drag can consume the up event and reset AppKit's click count.
struct TitleBarClicks {
    private var first: WindowClick?

    mutating func down(_ click: WindowClick, interval: TimeInterval) -> Bool {
        guard let first, click.time > first.time, click.time - first.time <= interval,
            first.transition == click.transition,
            TitleBarBehavior.withinClickSlop(from: first.point, to: click.point),
            TitleBarBehavior.withinClickSlop(from: first.frame.origin, to: click.frame.origin)
        else {
            first = click
            return false
        }
        self.first = nil
        return true
    }
}

enum WindowCoverage {
    static func quartzPoint(_ point: CGPoint, primaryHeight: CGFloat) -> CGPoint {
        CGPoint(x: point.x, y: primaryHeight - point.y)
    }

    static func covers(_ point: CGPoint, layer: Int, owner: String?, bounds: CGRect) -> Bool {
        layer == 0 && owner?.hasPrefix("ThemeWidgetControlViewService") != true && bounds.contains(point)
    }

    /// Check only a prospective green-button click. The system's tiling menu may be above it.
    @MainActor static func unobstructed(_ point: CGPoint, in window: NSWindow) -> Bool {
        guard window.windowNumber > 0, let primary = NSScreen.screens.first,
            let list = CGWindowListCopyWindowInfo(.optionOnScreenAboveWindow, CGWindowID(window.windowNumber))
                as? [[String: Any]]
        else { return false }
        let location = quartzPoint(point, primaryHeight: primary.frame.height)
        for info in list {
            guard let layer = info[kCGWindowLayer as String] as? Int else { return false }
            guard layer == 0 else { continue }
            guard let bounds = info[kCGWindowBounds as String] as? NSDictionary,
                let rect = CGRect(dictionaryRepresentation: bounds)
            else { return false }
            let owner = info[kCGWindowOwnerName as String] as? String
            if covers(location, layer: layer, owner: owner, bounds: rect) { return false }
        }
        return true
    }
}
