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

extension WindowTests {
    private func click(_ time: Double, x: CGFloat = 66, y: CGFloat = 1058,
                       offset: CGFloat = 0, transition: Int = 0) -> WindowClick {
        WindowClick(point: CGPoint(x: x, y: y), time: time,
                    frame: screen.offsetBy(dx: offset, dy: 0), transition: transition)
    }

    @Test func consecutiveDownsNeedNeitherAnUpNorAppKitClickCount() {
        var clicks = TitleBarClicks()
        let interval = NSEvent.doubleClickInterval
        let first = clicks.down(click(0, x: 400), interval: interval)
        #expect(!first)
        let second = clicks.down(click(interval, x: 403), interval: interval)
        #expect(second)
        let third = clicks.down(click(interval * 1.5, x: 403), interval: interval)
        #expect(!third)
    }

    @Test func titleClicksRejectSlowPairsDragsAndDuplicateDowns() {
        for end in [click(0), click(0.51), click(0.2, x: 71), click(0.2, offset: 5),
                    click(0.2, transition: 1)] {
            var clicks = TitleBarClicks()
            let initial = clicks.down(click(0), interval: 0.5)
            #expect(!initial)
            let rejected = clicks.down(end, interval: 0.5)
            #expect(!rejected)
        }
    }

    @Test func greenButtonRequiresAShortClickInsideTheButton() {
        let rect = CGRect(x: 60, y: 1052, width: 12, height: 12)
        let start = click(0)
        #expect(start.greenAction(on: click(0.55, x: 70), in: rect, option: false) == .fullScreen)
        #expect(start.greenAction(on: click(0.1), in: rect, option: true) == .zoom)
        for end in [click(0.551), click(-1), click(0.1, x: 71), click(0.1, offset: 1),
                    click(0.1, transition: 1)] {
            #expect(start.greenAction(on: end, in: rect, option: false) == nil)
        }
        let edge = click(0, x: 61)
        #expect(edge.greenAction(on: click(0.1, x: 59), in: rect, option: true) == nil)
        #expect(click(0, x: 59).greenAction(on: click(0.1, x: 61), in: rect, option: false) == nil)
    }

    @Test func nativeTransitionSuppressesFallbackEvenAtTheSameSize() {
        let release = click(1, transition: 2)
        #expect(release.stillUnhandled(frame: screen, transition: 2))
        #expect(!release.stillUnhandled(frame: screen, transition: 3))
        #expect(!release.stillUnhandled(frame: screen.insetBy(dx: 5, dy: 0), transition: 2))
    }

    @Test func normalWindowsCoverTheButtonButTheSystemPopupDoesNot() {
        let point = WindowCoverage.quartzPoint(click(0).point, primaryHeight: 1117)
        #expect(point == CGPoint(x: 66, y: 59))
        let otherScreen = WindowCoverage.quartzPoint(CGPoint(x: -100, y: 1200), primaryHeight: 1117)
        #expect(otherScreen == CGPoint(x: -100, y: -83))
        let bounds = CGRect(x: 42, y: 30, width: 600, height: 400)
        #expect(WindowCoverage.covers(point, layer: 0, owner: "Roundtable", bounds: bounds))
        #expect(WindowCoverage.covers(point, layer: 0, owner: nil, bounds: bounds))
        #expect(!WindowCoverage.covers(otherScreen, layer: 0, owner: nil, bounds: bounds))
        #expect(!WindowCoverage.covers(point, layer: 101, owner: nil, bounds: bounds))
        #expect(!WindowCoverage.covers(point, layer: 0, owner: "ThemeWidgetControlViewService", bounds: bounds))
        #expect(!WindowCoverage.covers(
            point, layer: 0, owner: "ThemeWidgetControlViewService (Roundtable · 圆桌)", bounds: bounds))
    }
}
