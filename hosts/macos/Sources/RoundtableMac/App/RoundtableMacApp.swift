import SwiftUI

@main
struct RoundtableMacApp: App {
    /// Identifies the main window for `openWindow`.
    static let mainWindow = "main"

    @NSApplicationDelegateAdaptor private var delegate: AppDelegate

    init() {
        let saved = UserDefaults.standard.string(forKey: AppLanguage.storageKey)
        L10n.shared.select(saved.flatMap(AppLanguage.init(rawValue:)) ?? .system)
    }

    var body: some Scene {
        Window("Roundtable", id: Self.mainWindow) {
            MainWindowView()
                .environment(delegate.store)
                .themedRoot()
        }
        .windowToolbarStyle(.unified(showsTitle: false))
        .defaultSize(width: 1360, height: 860)
        .commands { AppCommands(store: delegate.store) }

        MenuBarExtra("Roundtable", systemImage: "circle.dotted.circle") {
            MenuBarPopover()
                .environment(delegate.store)
                .themedRoot()
        }
        .menuBarExtraStyle(.window)

        Settings {
            SettingsView()
                .environment(delegate.store)
                .themedRoot()
        }
    }
}
