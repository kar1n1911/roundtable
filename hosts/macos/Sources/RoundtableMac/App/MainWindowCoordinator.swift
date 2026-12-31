import AppKit
import Observation
import SwiftUI

/// Looks after the main window where SwiftUI leaves gaps: zooming back after a maximized launch,
/// the state behind the full screen command, and bringing the window back.
///
/// The window's delegate belongs to SwiftUI, so this only listens to notifications.
@MainActor
@Observable
final class MainWindowCoordinator {
    static let shared = MainWindowCoordinator()
    static let frameKey = "rt.mac.normalFrame"

    private(set) var isFullScreen = false
    @ObservationIgnored private(set) weak var window: NSWindow?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var observers: [any NSObjectProtocol] = []
    @ObservationIgnored private let titleBar = TitleBarBehavior()
    @ObservationIgnored private var isDragged = false
    @ObservationIgnored private var settling: Task<Void, Never>?

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    func attach(_ window: NSWindow) {
        guard window !== self.window else { return }
        observers.forEach(NotificationCenter.default.removeObserver)
        self.window = window
        window.styleMask.insert(.resizable)
        enableFullScreen(window)
        titleBar.watch(window)
        isFullScreen = window.styleMask.contains(.fullScreen)
        observers = [
            observe(NSWindow.didResizeNotification) { $0.rememberWhenSettled() },
            observe(NSWindow.didMoveNotification) { $0.rememberWhenSettled() },
            // The animation of a zoom counts as live resizing too, but holds no button.
            observe(NSWindow.willStartLiveResizeNotification) { $0.isDragged = NSEvent.pressedMouseButtons & 1 == 1 },
            observe(NSWindow.didEndLiveResizeNotification) { if $0.isDragged { $0.teachZoom() } },
            observe(NSWindow.willEnterFullScreenNotification) {
                $0.titleBar.transitionStarted()
                $0.isFullScreen = true
            },
            observe(NSWindow.didEnterFullScreenNotification) { _ in TitleBarBehavior.showMaterial(false) },
            observe(NSWindow.willExitFullScreenNotification) {
                $0.titleBar.transitionStarted()
                $0.isFullScreen = false
                TitleBarBehavior.showMaterial(true)
            },
        ]
        // SwiftUI restores the saved frame after it has put the views into the window.
        Task {
            guard self.window === window else { return }
            self.enableFullScreen(window)
            if self.isFullScreen { TitleBarBehavior.showMaterial(false) }
            else { self.teachZoom() }
        }
    }

    // macOS 14 has no SwiftUI full-screen modifier. Recheck after scene restoration.
    private func enableFullScreen(_ window: NSWindow) {
        let behavior = window.collectionBehavior.subtracting([.fullScreenNone, .fullScreenAuxiliary])
            .union(.fullScreenPrimary)
        if window.collectionBehavior != behavior { window.collectionBehavior = behavior }
    }

    /// AppKit zooms back to the frame it had before zooming. A window that was restored or dragged
    /// to the full size has none, and zooming it does nothing. Zooming once from the normal frame
    /// supplies it, so the menu, the green button and the title bar all keep their native behavior.
    func teachZoom() {
        guard let window, !isFullScreen, let visible = window.screen?.visibleFrame else { return }
        guard WindowFrames.fills(window.frame, visible) else { return remember() }
        window.setFrame(WindowFrames.normal(saved: savedFrame, in: visible), display: false)
        window.zoom(nil)
    }

    /// False when the window is closed and SwiftUI has to open it.
    func bringBack() -> Bool {
        guard let window, window.isVisible || window.isMiniaturized else { return false }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        return true
    }

    func toggleFullScreen() {
        _ = bringBack()
        window?.toggleFullScreen(nil)
    }

    private var savedFrame: CGRect? {
        defaults.string(forKey: Self.frameKey).map(NSRectFromString)
    }

    /// Zooming and full screen animate through sizes that nobody chose.
    private func rememberWhenSettled() {
        settling?.cancel()
        settling = Task {
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { remember() }
        }
    }

    private func remember() {
        guard let window, window.isVisible, !window.isMiniaturized, !isFullScreen, !window.inLiveResize,
            let visible = window.screen?.visibleFrame, !WindowFrames.fills(window.frame, visible)
        else { return }
        defaults.set(NSStringFromRect(window.frame), forKey: Self.frameKey)
    }

    private func observe(
        _ name: Notification.Name, _ action: @escaping @MainActor (MainWindowCoordinator) -> Void
    ) -> any NSObjectProtocol {
        NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { if let self { action(self) } }
        }
    }
}

/// Hands the window around the main view to the coordinator.
struct MainWindowAccessor: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { Probe() }
    func updateNSView(_ view: NSView, context: Context) {}

    private final class Probe: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let window { MainWindowCoordinator.shared.attach(window) }
        }

        /// Lies behind the content and must never take a click from it.
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }
}
