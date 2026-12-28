import SwiftUI

/// The app's part of the menu bar.
struct AppCommands: Commands {
    @Bindable var store: StudioStore
    @AppStorage(AppLanguage.storageKey) private var language = AppLanguage.system
    @AppStorage(AppFont.storageKey) private var family = AppFont.theme
    @AppStorage(AppFontScale.storageKey) private var scale = AppFontScale.regular
    @AppStorage(VisualStyle.storageKey) private var style = VisualStyle.paper

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button(tr("打开目录…", "Open Folder…")) { inMainWindow { store.chooseProject() } }
                .keyboardShortcut("o")
            Button(tr("新建 Git 项目…", "New Git Project…")) { inMainWindow { store.isCreatingProject = true } }
                .keyboardShortcut("n")
            Button(tr("无项目讨论室", "No Project")) { inMainWindow { store.perform { try await store.selectRoom("main") } } }
        }
        CommandGroup(before: .toolbar) {
            Button(tr("命令面板", "Command Palette")) { inMainWindow { store.isPaletteOpen.toggle() } }
                .keyboardShortcut("k")
            Button(store.isInspectorOpen ? tr("隐藏席位栏", "Hide Seats") : tr("显示席位栏", "Show Seats")) {
                store.isInspectorOpen.toggle()
            }
            .keyboardShortcut("i", modifiers: [.command, .option])
            Divider()
        }
        CommandMenu(tr("工作区", "Workspaces")) {
            ForEach(Workspace.allCases) { workspace in
                Button(workspace.title) { inMainWindow { store.workspace = workspace } }
                    .keyboardShortcut(workspace.shortcut)
            }
            Divider()
            Button(tr("自动组队", "Auto Team")) { inMainWindow { store.perform(store.formTeam) } }
                .disabled(!store.isOnline || store.isRoomLocked)
            Button(tr("刷新当前房间", "Refresh Room")) { store.perform(store.refresh) }
                .keyboardShortcut("r", modifiers: [.command, .shift])
        }
        CommandMenu(tr("外观", "Appearance")) {
            Picker(tr("界面风格", "Visual Style"), selection: $style) {
                ForEach(VisualStyle.allCases) { Text($0.name).tag($0) }
            }
            Picker(
                tr("语言", "Language"),
                selection: Binding(
                    get: { language },
                    set: {
                        language = $0
                        L10n.shared.select($0)
                    })
            ) {
                ForEach(AppLanguage.allCases) { Text($0.name).tag($0) }
            }
            Picker(tr("字体", "Font Family"), selection: $family) {
                ForEach(AppFont.allCases) { Text($0.name).tag($0) }
            }
            Picker(tr("字号", "Text Size"), selection: $scale) {
                ForEach(AppFontScale.allCases) { Text($0.name).tag($0) }
            }
        }
    }

    /// The window may be closed while its menus are still available.
    private func inMainWindow(_ action: () -> Void) {
        AppDelegate.showMainWindow()
        action()
    }
}
