import AppKit
import UserNotifications

/// Tells the user about finished work while they are in another app.
@MainActor
protocol StatusNotifier {
    func notify(title: String, body: String)
}

struct SystemNotifier: StatusNotifier {
    func notify(title: String, body: String) {
        // Notifications need an app bundle; a plain `swift run` has none.
        guard Bundle.main.bundleIdentifier != nil, !NSApplication.shared.isActive else { return }
        Task {
            let center = UNUserNotificationCenter.current()
            guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            try? await center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
    }
}
