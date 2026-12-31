import SwiftUI

/// Opens a folder or file in another app. A single app gets a plain button, no app shows nothing.
struct OpenInMenu: View {
    @Environment(StudioStore.self) private var store
    var url: URL
    var apps: [ProjectApp]

    var body: some View {
        if apps.count == 1, let app = apps.first {
            ActionButton(app.label, symbol: "arrow.up.forward.app") { try await app.open(url) }
                .help(tr("用\(app.label)打开", "Open in \(app.label)"))
        } else if !apps.isEmpty {
            Menu {
                ForEach(apps) { app in
                    Button(app.label, systemImage: app.symbol) { store.perform { try await app.open(url) } }
                }
            } label: {
                Label(tr("打开方式", "Open in"), systemImage: "arrow.up.forward.app")
            }
            .menuStyle(.button)
            .rtButton()
            .fixedSize()
        }
    }
}
