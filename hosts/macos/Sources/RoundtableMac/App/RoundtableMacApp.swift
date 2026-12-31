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

    // The automatic policy already allows full screen here (checked on macOS 27.2).
    // Stating it keeps the green button independent of how a macOS version resolves automatic.
    @ViewBuilder private var mainContent: some View {
        if #available(macOS 15, *) {
            MainWindowView().windowFullScreenBehavior(.enabled)
        } else {
            MainWindowView()
        }
    }

    var body: some Scene {
        Window("Roundtable", id: Self.mainWindow) {
            mainContent
                .environment(delegate.store)
                .themedRoot()
        }
        .windowToolbarStyle(.unified(showsTitle: false))
        .defaultSize(WindowFrames.standard)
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
