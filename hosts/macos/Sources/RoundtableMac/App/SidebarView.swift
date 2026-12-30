import SwiftUI

/// The projects. Ideas without one stay on top.
struct SidebarView: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        List {
            Section(tr("项目", "Projects")) {
                ForEach(Array(store.orderedRooms.enumerated()), id: \.element.id) { index, entry in
                    row(entry, number: index + 1)
                }
            }
            Section {
                SidebarRow(title: tr("打开已有项目…", "Open Project…"), symbol: "folder.badge.plus", action: store.chooseProject)
                    .help(tr("⌘O，也可以把文件夹拖进窗口", "⌘O, or drop a folder onto the window"))
                SidebarRow(title: tr("新建空项目…", "New Project…"), symbol: "plus.square.on.square") {
                    store.isCreatingProject = true
                }
                .help("⌘N")
            }
        }
        .listStyle(.sidebar)
        .scrollContentBackground(.hidden)
        .background { ColumnBackground() }
        .safeAreaInset(edge: .bottom) { SidebarFooter() }
    }

    private func row(_ entry: RoomListEntry, number: Int) -> some View {
        let isIdea = entry.room == RoomListEntry.ideaRoom
        return SidebarRow(
            title: entry.title, symbol: isIdea ? "lightbulb" : entry.project == nil ? "bubble.left" : "folder",
            isSelected: entry.room == store.room
        ) {
            store.perform { try await store.selectRoom(entry.room) }
        } trailing: {
            if store.liveControls[entry.room] != nil {
                StatusBadge(status: .running)
            } else if let status = store.statuses[entry.room] {
                StatusBadge(status: status)
            } else if number <= 9 {
                Hint("⌘\(number)")
            }
        }
        .help(entry.project?.path ?? tr("还没有项目时，从一个想法开始", "Start from an idea, without a project"))
        .contextMenu {
            if let project = entry.project {
                ForEach(ProjectApp.installed) { app in
                    Button(tr("用\(app.label)打开", "Open in \(app.label)")) {
                        store.perform { try await app.open(project.url) }
                    }
                }
            }
        }
    }
}

private struct SidebarFooter: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        HStack {
            SettingsLink { Label(tr("设置…", "Settings…"), systemImage: "gearshape") }
                .help("⌘,")
            Spacer(minLength: 4)
            if store.hasArchive {
                Button(tr("过往记录", "Archive"), systemImage: "clock.arrow.circlepath") { store.isArchiveOpen = true }
                    .help(tr("查看以前的研究报告", "Read earlier research reports"))
            }
        }
        .rtButton(.ghost)
        .padding(10)
    }
}

private struct SidebarRow<Trailing: View>: View {
    @Environment(\.rtTheme) private var theme
    var title: String
    var symbol: String
    var isSelected = false
    var action: () -> Void
    @ViewBuilder var trailing: Trailing

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol)
                    .foregroundStyle(isSelected ? theme.accent : theme.muted)
                    .frame(width: 18)
                Text(title).font(theme.body).lineLimit(2)
                Spacer(minLength: 4)
                trailing
            }
            .fontWeight(isSelected ? .medium : .regular)
            .padding(.vertical, 3)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .listRowBackground(
            RoundedRectangle(cornerRadius: 7)
                .fill(isSelected ? theme.accent.opacity(0.13) : .clear)
                .padding(.horizontal, 8)
        )
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

extension SidebarRow where Trailing == EmptyView {
    init(title: String, symbol: String, action: @escaping () -> Void) {
        self.init(title: title, symbol: symbol, action: action) { EmptyView() }
    }
}

/// What a room is doing or waiting for.
struct StatusBadge: View {
    var status: RoomStatus
    var body: some View { Badge(status.label, status.isWorking ? \.good : \.warn) }
}

