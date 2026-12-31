import AppKit
import SwiftUI

/// Owns the app's state and keeps it alive while the main window is closed.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let store = StudioStore(supervisor: DaemonSupervisor())
    /// Set by the main window: SwiftUI only opens windows from inside a view.
    static var openMainWindow: (@MainActor () -> Void)?
    private var background: [Task<Void, Never>] = []
    private var signals: [any DispatchSourceSignal] = []

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Without an app bundle, as in `swift run`, macOS would not show a Dock icon.
        NSApplication.shared.setActivationPolicy(.regular)
        // Before the window exists, so that its controls start in the right appearance.
        let stored = UserDefaults.standard.string(forKey: VisualStyle.storageKey)
        (stored.flatMap(VisualStyle.init) ?? .paper).applyAppearance()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        background = [
            Task { [store] in await store.followEngine() },
            Task { [store] in await store.pollInBackground() },
        ]
        stopEngineOnSignals()
        NSApplication.shared.activate()
    }

    /// `kill` and Ctrl-C skip the normal quit, which would leave the engine running.
    private func stopEngineOnSignals() {
        signals = [SIGTERM, SIGINT].map { number in
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { [store] in
                MainActor.assumeIsolated {
                    store.supervisor.stop()
                    exit(0)
                }
            }
            source.resume()
            return source
        }
    }

    /// Closing the window leaves the app in the menu bar, so running work goes on.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        Self.showMainWindow()
        return false
    }

    /// Quitting stops the engine this app started, and with it any running work.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let working = store.statuses.filter(\.value.isWorking)
        guard store.supervisor.ownsEngine, !working.isEmpty else { return .terminateNow }
        let alert = NSAlert()
        alert.messageText = tr("退出会中断正在进行的工作", "Quitting will interrupt active work")
        let lines = working.map { "\(store.roomTitle($0.key)) · \($0.value.label)" }.sorted()
        alert.informativeText =
            lines.joined(separator: "\n")
            + tr("\n\n只关闭窗口时，工作会在菜单栏中继续。", "\n\nClose the window to keep working from the menu bar.")
        alert.addButton(withTitle: tr("继续工作", "Keep Working"))
        alert.addButton(withTitle: tr("仍要退出", "Quit Anyway")).hasDestructiveAction = true
        return alert.runModal() == .alertSecondButtonReturn ? .terminateNow : .terminateCancel
    }

    func applicationWillTerminate(_ notification: Notification) {
        background.forEach { $0.cancel() }
        store.supervisor.stop()
    }

    static func showMainWindow() {
        if !MainWindowCoordinator.shared.bringBack() { openMainWindow?() }
        NSApplication.shared.activate()
    }
}
