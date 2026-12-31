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

/// Keep native tracking and the tiling menu. Only fill in clicks that AppKit missed.
@MainActor
final class TitleBarBehavior {
    private var local: Any?
    private var global: Any?
    private var transition = 0
    private var greenDown: WindowClick?
    private var titleClicks = TitleBarClicks()
    private var lastEvent: (time: TimeInterval, type: NSEvent.EventType)?
    private var pending: Task<Void, Never>?

    isolated deinit {
        stopWatching()
    }

    private func stopWatching() {
        if let local { NSEvent.removeMonitor(local) }
        if let global { NSEvent.removeMonitor(global) }
        lastEvent = nil
        transitionStarted()
    }

    func transitionStarted() {
        transition += 1
        pending?.cancel()
        greenDown = nil
        titleClicks = TitleBarClicks()
    }

    func watch(_ window: NSWindow) {
        stopWatching()
        let clicks: NSEvent.EventTypeMask = [.leftMouseDown, .leftMouseUp]
        local = NSEvent.addLocalMonitorForEvents(matching: clicks) { [weak self, weak window] event in
            if let window { self?.handle(event, in: window, isLocal: true) }
            return event
        }
        // The system zoom menu can receive both halves of a click intended for the green button.
        global = NSEvent.addGlobalMonitorForEvents(matching: clicks) { [weak self, weak window] event in
            if let window { self?.handle(event, in: window, isLocal: false) }
        }
    }

    private static func available(_ window: NSWindow) -> Bool {
        window.isVisible && !window.isMiniaturized
            && !window.styleMask.contains(.fullScreen) && window.attachedSheet == nil
    }

    static func zoomButtonScreenRect(in window: NSWindow) -> CGRect? {
        guard available(window), let button = window.standardWindowButton(.zoomButton),
            button.isEnabled, !button.isHiddenOrHasHiddenAncestor, button.window === window
        else { return nil }
        return window.convertToScreen(button.convert(button.bounds, to: nil))
    }

    private func handle(_ event: NSEvent, in window: NSWindow, isLocal: Bool) {
        guard Self.available(window) else {
            greenDown = nil
            titleClicks = TitleBarClicks()
            return
        }
        if let lastEvent, event.timestamp < lastEvent.time
            || (event.timestamp == lastEvent.time && event.type == lastEvent.type) { return }
        lastEvent = (event.timestamp, event.type)
        let point = NSEvent.mouseLocation
        let click = WindowClick(point: point, time: event.timestamp, frame: window.frame, transition: transition)
        if event.type == .leftMouseUp {
            guard let start = greenDown else { return }
            greenDown = nil
            guard let rect = Self.zoomButtonScreenRect(in: window),
                let action = start.greenAction(on: click, in: rect, option: event.modifierFlags.contains(.option)),
                WindowCoverage.unobstructed(point, in: window)
            else { return }
            schedule(in: window, click: click, green: action)
            return
        }

        greenDown = nil
        if let rect = Self.zoomButtonScreenRect(in: window), rect.contains(point) {
            titleClicks = TitleBarClicks()
            if WindowCoverage.unobstructed(point, in: window) { greenDown = click }
        } else if isLocal, event.window === window, Self.isEmptyTitleBar(event.locationInWindow, in: window) {
            if titleClicks.down(click, interval: NSEvent.doubleClickInterval) {
                schedule(in: window, click: click, green: nil)
            }
        } else {
            titleClicks = TitleBarClicks()
        }
    }

    private func schedule(in window: NSWindow, click: WindowClick, green: WindowClick.GreenAction?) {
        pending?.cancel()
        pending = Task { [weak self, weak window] in
            do { try await Task.sleep(for: .milliseconds(green == nil ? 30 : 70)) }
            catch { return }
            guard let self, let window, Self.available(window),
                click.stillUnhandled(frame: window.frame, transition: self.transition)
            else { return }
            if let green {
                guard Self.zoomButtonScreenRect(in: window)?.contains(click.point) == true,
                    WindowCoverage.unobstructed(click.point, in: window)
                else { return }
                // The system tiling menu may still hold focus after swallowing the click.
                if !NSApp.isActive { NSApp.activate() }
                switch green {
                case .zoom: window.performZoom(nil)
                case .fullScreen: window.toggleFullScreen(nil)
                }
                return
            }
            guard Self.withinClickSlop(from: click.point, to: NSEvent.mouseLocation) else { return }
            switch TitleBarAction(preference: UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick")) {
            case .zoom: window.performZoom(nil)
            case .minimize: window.performMiniaturize(nil)
            case .nothing: break
            }
        }
    }

    nonisolated static func withinClickSlop(from start: CGPoint, to end: CGPoint) -> Bool {
        hypot(start.x - end.x, start.y - end.y) <= 4
    }

    static func isEmptyTitleBar(_ point: NSPoint, in window: NSWindow) -> Bool {
        guard point.y > window.contentLayoutRect.maxY,
            let hit = window.contentView?.superview?.hitTest(point)
        else { return false }
        for item in window.toolbar?.items ?? [] {
            guard let view = item.view, hit === view || hit.isDescendant(of: view) else { continue }
            return item.itemIdentifier == .flexibleSpace || item.itemIdentifier == .space
        }
        var ancestor: NSView? = hit
        while let view = ancestor {
            if view.className == "NSTitlebarView" || view.className == "_NSToolbarFlexibleSpace" { break }
            if view is NSControl || view.className.contains("ToolbarItemHostingView") { return false }
            ancestor = view.superview
        }
        return true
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
