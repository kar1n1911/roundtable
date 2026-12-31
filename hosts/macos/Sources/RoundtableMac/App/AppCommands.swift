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
            Button(tr("新想法", "New Idea")) { inMainWindow { store.perform(store.startNewIdea) } }
                .keyboardShortcut("n", modifiers: [.command, .shift])
            Button(tr("打开已有项目…", "Open Project…")) { inMainWindow { store.chooseProject() } }
                .keyboardShortcut("o")
            Button(tr("新建空项目…", "New Project…")) { inMainWindow { store.isCreatingProject = true } }
                .keyboardShortcut("n")
        }
        SidebarCommands()
        CommandGroup(before: .toolbar) {
            Button(tr("命令面板", "Command Palette")) { inMainWindow { store.isPaletteOpen.toggle() } }
                .keyboardShortcut("k")
            Divider()
        }
        // This scene gets no such item from the system, not even as a packaged app.
        CommandGroup(after: .sidebar) { FullScreenCommand() }
        CommandMenu(tr("项目", "Projects")) {
            ForEach(Array(store.projectRooms.prefix(9).enumerated()), id: \.element.id) { index, entry in
                Button(entry.title) { inMainWindow { store.perform { try await store.selectRoom(entry.room) } } }
                    .keyboardShortcut(KeyEquivalent(Character(String(index + 1))))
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

/// A view of its own, so that the title follows the window.
private struct FullScreenCommand: View {
    var body: some View {
        let window = MainWindowCoordinator.shared
        Button(
            window.isFullScreen ? tr("退出全屏幕", "Exit Full Screen") : tr("进入全屏幕", "Enter Full Screen"),
            action: window.toggleFullScreen
        )
        .keyboardShortcut("f", modifiers: [.command, .control])
    }
}
