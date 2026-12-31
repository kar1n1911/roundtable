import SwiftUI

struct PaletteCommand: Identifiable {
    var id: String
    var group: String
    var title: String
    /// Shown on the right and searched as well.
    var detail: String
    var symbol: String
    var action: @MainActor () -> Void

    /// Every word of the query has to appear somewhere.
    func matches(_ query: String) -> Bool {
        let text = "\(group) \(title) \(detail)"
        return query.split(separator: " ").allSatisfy { text.localizedCaseInsensitiveContains($0) }
    }
}

/// `Cmd + K`: jump to a project, change the style, or run a common action.
struct CommandPaletteView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @AppStorage(AppLanguage.storageKey) private var language = AppLanguage.system
    @AppStorage(AppFont.storageKey) private var family = AppFont.theme
    @AppStorage(AppFontScale.storageKey) private var scale = AppFontScale.regular
    @AppStorage(VisualStyle.storageKey) private var style = VisualStyle.paper
    @State private var query = ""
    @State private var selection = 0
    @Environment(\.openSettings) private var openSettings
    @FocusState private var isFocused: Bool

    var body: some View {
        let matching = commands.filter { $0.matches(query) }
        ZStack(alignment: .top) {
            Color.black.opacity(0.12)
                .ignoresSafeArea()
                .onTapGesture(perform: close)
            VStack(spacing: 0) {
                searchField(matching)
                Divider()
                results(matching)
            }
            .frame(width: 560)
            .clipShape(.rect(cornerRadius: 22))
            .liquidGlass(in: .rect(cornerRadius: 22), tint: theme.surface.opacity(0.55))
            .padding(.top, 84)
        }
        .onExitCommand(perform: close)
        .task {
            // Focus moves only after the field is in the window, when another field has it.
            try? await Task.sleep(for: .milliseconds(50))
            isFocused = true
        }
        .accessibilityAddTraits(.isModal)
    }

    private func searchField(_ matching: [PaletteCommand]) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(theme.muted)
            TextField(tr("搜索项目、设置、风格或操作", "Search projects, settings, appearance or actions"), text: $query)
                .textFieldStyle(.plain)
                .font(theme.textFont(17))
                .focused($isFocused)
                .onSubmit { run(matching) }
                .onKeyPress(.downArrow) { move(1, in: matching) }
                .onKeyPress(.upArrow) { move(-1, in: matching) }
                .onChange(of: query) { selection = 0 }
            Text("esc").font(theme.mono).foregroundStyle(theme.muted)
        }
        .padding(.horizontal, 16)
        .frame(height: 52)
    }

    private func results(_ matching: [PaletteCommand]) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(Array(matching.enumerated()), id: \.element.id) { index, command in
                        if index == 0 || matching[index - 1].group != command.group {
                            Hint(command.group).padding(.top, 8).padding(.horizontal, 10)
                        }
                        row(command, isSelected: index == selection)
                            .onHover { if $0 { selection = index } }
                            .onTapGesture { run([command]) }
                    }
                    if matching.isEmpty {
                        Hint(tr("没有匹配的命令", "No matching commands")).padding(20).frame(maxWidth: .infinity)
                    }
                }
                .padding(8)
            }
            .frame(maxHeight: 380)
            .onChange(of: selection) {
                if matching.indices.contains(selection) { proxy.scrollTo(matching[selection].id) }
            }
        }
    }

    private func row(_ command: PaletteCommand, isSelected: Bool) -> some View {
        HStack(spacing: 10) {
            Image(systemName: command.symbol).frame(width: 18).foregroundStyle(isSelected ? theme.accent : theme.muted)
            Text(command.title)
            Spacer()
            Text(command.detail).font(theme.small).foregroundStyle(theme.muted).lineLimit(1).truncationMode(.middle)
        }
        .padding(.horizontal, 10)
        .frame(height: 32)
        .background(isSelected ? theme.accent.opacity(0.15) : .clear, in: .rect(cornerRadius: 8))
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    private func move(_ step: Int, in matching: [PaletteCommand]) -> KeyPress.Result {
        // Arrow keys belong to the input method while it shows candidates.
        let editor = NSApplication.shared.keyWindow?.firstResponder as? NSTextView
        guard !matching.isEmpty, editor?.hasMarkedText() != true else { return .ignored }
        selection = (selection + step + matching.count) % matching.count
        return .handled
    }

    private func run(_ matching: [PaletteCommand]) {
        guard let command = matching.indices.contains(selection) ? matching[selection] : matching.first else { return }
        close()
        command.action()
    }

    private func close() { store.isPaletteOpen = false }

    private var commands: [PaletteCommand] {
        let rooms = store.projectRooms.enumerated().map { index, entry in
            PaletteCommand(
                id: "room.\(entry.room)", group: tr("项目", "Projects"), title: entry.title,
                detail: entry.room == store.room ? tr("当前", "Current") : entry.project?.path ?? "⌘\(index + 1)",
                symbol: entry.project == nil ? "bubble.left" : "folder"
            ) { store.perform { try await store.selectRoom(entry.room) } }
        }
        let styles = VisualStyle.allCases.map { option in
            PaletteCommand(
                id: "style.\(option.id)", group: tr("风格", "Style"), title: option.name,
                detail: option == style ? tr("当前风格", "Current style") : tr(option.englishName, ""),
                symbol: "paintpalette"
            ) { withAnimation(.spring(duration: 0.4)) { style = option } }
        }
        let settings = [
            PaletteCommand(id: "providers.manage", group: tr("设置", "Settings"),
                title: tr("管理 CLI 接入", "Manage Providers"), detail: "CLI", symbol: "terminal") {
                store.selectedSettingsTab = .providers
                openSettings()
            },
            PaletteCommand(id: "seats.manage", group: tr("设置", "Settings"),
                title: tr("高级席位与项目权限", "Advanced Seats and Project Access"), detail: "Seats", symbol: "person.2") {
                store.selectedSettingsTab = .seats
                openSettings()
            },
            PaletteCommand(id: "providers.refresh", group: tr("设置", "Settings"),
                title: tr("重新检测 CLI 连接", "Refresh CLI Connections"), detail: "Providers", symbol: "arrow.clockwise") {
                Task { await store.refreshProviderStatuses(force: true) }
            },
        ]
        let actions = [
            PaletteCommand(
                id: "action.idea", group: tr("操作", "Actions"), title: tr("新想法", "New Idea"), detail: "⇧⌘N",
                symbol: "square.and.pencil"
            ) {
                store.perform(store.startNewIdea)
            },
            PaletteCommand(
                id: "action.team", group: tr("操作", "Actions"), title: tr("自动组队", "Auto Team"), detail: "Auto-Team",
                symbol: "wand.and.stars"
            ) {
                store.perform(store.formTeam)
            },
            PaletteCommand(
                id: "action.open", group: tr("操作", "Actions"), title: tr("打开已有项目…", "Open Project…"), detail: "⌘O",
                symbol: "folder.badge.plus"
            ) {
                store.chooseProject()
            },
            PaletteCommand(
                id: "action.refresh", group: tr("操作", "Actions"), title: tr("刷新当前房间", "Refresh Room"), detail: "⇧⌘R",
                symbol: "arrow.clockwise"
            ) {
                store.perform(store.refresh)
            },
        ]
        let languages = AppLanguage.allCases.map { option in
            PaletteCommand(
                id: "language." + option.id, group: tr("语言", "Language"), title: option.name,
                detail: option == .zh ? "简体中文" : option.id, symbol: "globe"
            ) { language = option }
        }
        let fonts = AppFont.allCases.map { option in
            PaletteCommand(
                id: "font." + option.id, group: tr("字体", "Font Family"), title: option.name,
                detail: option == family ? "✓" : "", symbol: "textformat"
            ) { family = option }
        }
        let sizes = AppFontScale.allCases.map { option in
            PaletteCommand(
                id: "size." + option.id, group: tr("字号", "Text Size"), title: option.name,
                detail: option == scale ? "✓" : "", symbol: "textformat.size"
            ) { scale = option }
        }
        let archive = PaletteCommand(
            id: "archive", group: tr("操作", "Actions"), title: tr("过往记录", "Archive"), detail: "",
            symbol: "clock.arrow.circlepath"
        ) { store.isArchiveOpen = true }
        return actions + (store.hasArchive ? [archive] : []) + rooms + settings + styles + languages + fonts + sizes
    }
}
