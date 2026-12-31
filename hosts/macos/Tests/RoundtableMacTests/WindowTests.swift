import AppKit
import Testing

@testable import RoundtableMac

/// Geometry and settings of the main window. The windows here are never shown.
@MainActor
@Suite struct WindowTests {
    private let screen = CGRect(x: 0, y: 0, width: 1728, height: 1084)

    @Test func aWindowFillsTheScreenWithinTwoPoints() {
        #expect(WindowFrames.fills(screen, screen))
        #expect(WindowFrames.fills(screen.insetBy(dx: 2, dy: 1), screen))
        #expect(!WindowFrames.fills(screen.insetBy(dx: 3, dy: 0), screen))
        // As large as the screen, but on another one.
        #expect(!WindowFrames.fills(screen.offsetBy(dx: 1728, dy: 0), screen))
    }

    @Test func theRememberedFrameComesBack() {
        let saved = CGRect(x: 100, y: 150, width: 1200, height: 800)
        #expect(WindowFrames.normal(saved: saved, in: screen) == saved)
        #expect(WindowFrames.normal(saved: nil, in: screen) == CGRect(x: 184, y: 112, width: 1360, height: 860))
        #expect(WindowFrames.normal(saved: .zero, in: screen).size == WindowFrames.standard)
    }

    @Test func aFrameFromAnotherScreenIsCentered() {
        let elsewhere = CGRect(x: 2000, y: 300, width: 1000, height: 700)
        #expect(WindowFrames.normal(saved: elsewhere, in: screen) == CGRect(x: 364, y: 192, width: 1000, height: 700))
        let second = CGRect(x: -1920, y: 40, width: 1920, height: 1040)
        #expect(second.contains(WindowFrames.normal(saved: nil, in: second)))
    }

    /// Otherwise zooming back would change nothing, which is the bug.
    @Test func theNormalFrameNeverFillsTheScreen() {
        let small = CGRect(x: 0, y: 0, width: 1280, height: 775)
        for (saved, area) in [(nil, small), (screen, screen), (small, small)] as [(CGRect?, CGRect)] {
            let frame = WindowFrames.normal(saved: saved, in: area)
            #expect(area.contains(frame) && !WindowFrames.fills(frame, area))
        }
    }

    @Test func doubleClickAllowsJitterButRejectsDragging() {
        let start = CGPoint(x: 100, y: 80)
        #expect(TitleBarBehavior.withinClickSlop(from: start, to: CGPoint(x: 100.25, y: 77)))
        #expect(TitleBarBehavior.withinClickSlop(from: start, to: CGPoint(x: 96, y: 80)))
        #expect(!TitleBarBehavior.withinClickSlop(from: start, to: CGPoint(x: 103, y: 83)))
        #expect(!TitleBarBehavior.withinClickSlop(from: start, to: CGPoint(x: 120, y: 80)))
    }

    @Test func titleBarFollowsTheSystemSetting() {
        #expect(TitleBarAction(preference: nil) == .zoom)
        #expect(TitleBarAction(preference: "Maximize") == .zoom && TitleBarAction(preference: "Fill") == .zoom)
        #expect(TitleBarAction(preference: "Minimize") == .minimize)
        #expect(TitleBarAction(preference: "None") == .nothing)
    }

    @Test func sceneRestorationCannotLeaveTheGreenButtonInZoomOnlyMode() async throws {
        let defaults = try #require(UserDefaults(suiteName: "rt-window-tests"))
        let coordinator = MainWindowCoordinator(defaults: defaults)
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 600),
                              styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: true)
        coordinator.attach(window)
        // The restored SwiftUI window on macOS 27.2 had these flags after attachment.
        window.collectionBehavior = [.primary, .fullScreenNone]
        for _ in 0..<10 where window.collectionBehavior.contains(.fullScreenNone) { await Task.yield() }
        #expect(window.collectionBehavior.contains([.primary, .fullScreenPrimary]))
        #expect(!window.collectionBehavior.contains(.fullScreenNone))
        #expect(window.standardWindowButton(.zoomButton)?.isEnabled == true)
    }

    @Test func attachingAllowsFullScreen() throws {
        let defaults = try #require(UserDefaults(suiteName: "rt-window-tests"))
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 600), styleMask: .titled, backing: .buffered, defer: true)
        window.collectionBehavior = [.fullScreenNone]
        let coordinator = MainWindowCoordinator(defaults: defaults)
        coordinator.attach(window)
        #expect(window.collectionBehavior.contains(.fullScreenPrimary))
        #expect(!window.collectionBehavior.contains(.fullScreenNone) && window.styleMask.contains(.resizable))
        // A closed window is left to SwiftUI.
        #expect(!coordinator.bringBack() && !coordinator.isFullScreen)
    }
}
