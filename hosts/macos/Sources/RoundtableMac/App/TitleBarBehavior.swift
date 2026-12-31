import AppKit

/// What the system does on a double click on a title bar.
enum TitleBarAction: Equatable {
    case zoom, minimize, nothing

    /// The value of `AppleActionOnDoubleClick`, which the user picks in System Settings.
    init(preference: String?) {
        self =
            switch preference {
            case "Minimize": .minimize
            case "None": .nothing
            default: .zoom
            }
    }
}

/// Repairs two things a toolbar without its own background breaks on macOS: the double click on the
/// title bar, which never reaches AppKit, and a gray strip behind the toolbar in full screen.
@MainActor
final class TitleBarBehavior {
    private var monitor: Any?
    private var pressed: NSPoint?

    func watch(_ window: NSWindow) {
        pressed = nil
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp]) {
            [weak self, weak window] event in
            if let window, event.window === window { self?.handle(event, in: window) }
            return event
        }
    }

    private func handle(_ event: NSEvent, in window: NSWindow) {
        guard event.clickCount == 2, !window.styleMask.contains(.fullScreen) else { return }
        if event.type == .leftMouseDown {
            pressed = Self.isEmptyTitleBar(event.locationInWindow, in: window) ? event.locationInWindow : nil
            return
        }
        guard let start = pressed else { return }
        pressed = nil
        let end = event.locationInWindow
        guard Self.withinClickSlop(from: start, to: end), Self.isEmptyTitleBar(end, in: window) else { return }
        let before = window.frame
        // After AppKit had its turn, so that a release that handles the click does not zoom twice.
        DispatchQueue.main.async {
            guard window.frame == before, !window.isMiniaturized else { return }
            switch TitleBarAction(preference: UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick")) {
            case .zoom: window.performZoom(nil)
            case .minimize: window.performMiniaturize(nil)
            case .nothing: break
            }
        }
    }

    /// Allow small trackpad drift in screen points, independent of display scale.
    static func withinClickSlop(from start: CGPoint, to end: CGPoint) -> Bool {
        hypot(start.x - end.x, start.y - end.y) <= 4
    }

    /// Above the content, and neither on a window button nor on a toolbar item.
    private static func isEmptyTitleBar(_ point: NSPoint, in window: NSWindow) -> Bool {
        guard point.y > window.contentLayoutRect.maxY,
            let hit = window.contentView?.superview?.hitTest(point), !(hit is NSControl)
        else { return false }
        return !(window.toolbar?.items ?? []).contains { item in item.view.map(hit.isDescendant) ?? false }
    }

    /// In full screen AppKit moves the toolbar to a window of its own and puts a material behind it.
    /// No public switch removes it. Should the names change, the strip comes back and nothing else.
    static func showMaterial(_ isShown: Bool) {
        for window in NSApplication.shared.windows where window.className == "NSToolbarFullScreenWindow" {
            guard let root = window.contentView else { continue }
            for view in descendants(of: root) where view.className == "NSTitlebarBackgroundView" { view.isHidden = !isShown }
        }
    }

    private static func descendants(of view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants(of: $0) }
    }
}
