import AppKit
import SwiftUI
import Testing

/// Real AppKit windows, which are never visible.
@MainActor
enum TestWindow {
    static let size = CGSize(width: 900, height: 640)

    static func open(_ view: some View, size: CGSize = size) -> NSWindow {
        let window = NSWindow(
            contentRect: CGRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: view.frame(maxWidth: .infinity, maxHeight: .infinity))
        window.setContentSize(size)
        settle(window)
        return window
    }

    static func settle(_ window: NSWindow) {
        for _ in 0..<4 {
            window.contentView?.layoutSubtreeIfNeeded()
            RunLoop.main.run(until: .now + 0.02)
        }
    }

    /// Buttons take clicks only in an open window, so it is opened fully transparent.
    static func click(_ point: CGPoint, in window: NSWindow) throws {
        window.alphaValue = 0
        window.orderFrontRegardless()
        settle(window)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            window.sendEvent(try #require(NSEvent.mouseEvent(
                with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1)))
        }
        settle(window)
    }

    static func scrollViews(in view: NSView?) -> [NSScrollView] {
        guard let view else { return [] }
        return (view is NSScrollView ? [view as! NSScrollView] : []) + view.subviews.flatMap { scrollViews(in: $0) }
    }
}
