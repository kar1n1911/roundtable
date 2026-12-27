import SwiftUI

/// The app's part of the menu bar.
struct AppCommands: Commands {
    @Bindable var store: StudioStore
    @AppStorage(VisualStyle.storageKey) private var style = VisualStyle.paper

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("打开目录…") { inMainWindow { store.chooseProject() } }
                .keyboardShortcut("o")
            Button("新建 Git 项目…") { inMainWindow { store.isCreatingProject = true } }
                .keyboardShortcut("n")
            Button("无项目讨论室") { inMainWindow { store.perform { try await store.selectRoom("main") } } }
        }
        CommandGroup(before: .toolbar) {
            Button("命令面板") { inMainWindow { store.isPaletteOpen.toggle() } }
                .keyboardShortcut("k")
            Button(store.isInspectorOpen ? "隐藏席位栏" : "显示席位栏") { store.isInspectorOpen.toggle() }
                .keyboardShortcut("i", modifiers: [.command, .option])
            Divider()
        }
        CommandMenu("工作区") {
            ForEach(Workspace.allCases) { workspace in
                Button(workspace.title) { inMainWindow { store.workspace = workspace } }
                    .keyboardShortcut(workspace.shortcut)
            }
            Divider()
            Button("自动组队") { inMainWindow { store.perform(store.formTeam) } }
                .disabled(!store.isOnline || store.isRoomLocked)
            Button("刷新当前房间") { store.perform(store.refresh) }
                .keyboardShortcut("r", modifiers: [.command, .shift])
        }
        CommandMenu("风格") {
            Picker("风格", selection: $style) {
                ForEach(VisualStyle.allCases) { Text("\($0.name) · \($0.englishName)").tag($0) }
            }
            .pickerStyle(.inline)
            .labelsHidden()
        }
    }

    /// The window may be closed while its menus are still available.
    private func inMainWindow(_ action: () -> Void) {
        AppDelegate.showMainWindow()
        action()
    }
}
