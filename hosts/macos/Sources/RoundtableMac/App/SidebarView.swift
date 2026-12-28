import SwiftUI

/// Workspaces, projects and the permission of the open project.
struct SidebarView: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        List {
            Section(tr("工作区", "Workspaces")) {
                ForEach(Workspace.allCases) { workspace in
                    SidebarRow(
                        title: workspace.title, symbol: workspace.symbol, isSelected: store.workspace == workspace
                    ) {
                        store.workspace = workspace
                    } trailing: {
                        WorkspaceBadge(workspace: workspace)
                    }
                }
            }
            Section(tr("项目", "Projects")) {
                ForEach(store.rooms) { entry in
                    SidebarRow(
                        title: entry.title, symbol: entry.project == nil ? "bubble.left" : "folder",
                        isSelected: entry.room == store.room
                    ) {
                        store.perform { try await store.selectRoom(entry.room) }
                    } trailing: {
                        if let status = store.statuses[entry.room] { StatusBadge(status: status) }
                    }
                    .help(entry.project?.path ?? entry.room)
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
            Section {
                SidebarRow(title: tr("打开目录…", "Open Folder…"), symbol: "folder.badge.plus", action: store.chooseProject)
                SidebarRow(title: tr("新建 Git 项目…", "New Git Project…"), symbol: "plus.square.on.square") {
                    store.isCreatingProject = true
                }
                SidebarRow(title: tr("无项目讨论室", "No Project"), symbol: "cup.and.saucer") {
                    store.perform { try await store.selectRoom("main") }
                }
            }
        }
        .listStyle(.sidebar)
        .scrollContentBackground(.hidden)
        .background { ColumnBackground() }
        .safeAreaInset(edge: .bottom) {
            if let snapshot = store.snapshot, snapshot.project != nil { PermissionPicker(snapshot: snapshot) }
        }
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

struct StatusBadge: View {
    var status: RoomStatus
    var body: some View { Badge(status.label, status.isWorking ? \.good : \.warn) }
}

private struct WorkspaceBadge: View {
    @Environment(StudioStore.self) private var store
    var workspace: Workspace

    var body: some View {
        switch workspace {
        case .convergence:
            if store.controlRunning { StatusBadge(status: .running) }
        case .research:
            if store.study?.isActive == true { StatusBadge(status: .studying) }
        case .plan:
            if store.isDrafting {
                StatusBadge(status: .drafting)
            } else if store.plan?.status == "running" {
                StatusBadge(status: .running)
            } else if let attention = store.plan?.attention {
                StatusBadge(status: attention)
            }
        case .tasks:
            let unfinished = store.snapshot?.tasks.count { $0.state != "done" } ?? 0
            if unfinished > 0 { Badge("\(unfinished)") }
        case .discussion, .history, .members:
            EmptyView()
        }
    }
}

private struct PermissionPicker: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot

    var body: some View {
        // The engine decides: the picker shows the new value once it has been accepted.
        let selection = Binding(get: { snapshot.permission }, set: { store.requestPermission($0) })
        VStack(alignment: .leading, spacing: 5) {
            Picker(selection: selection) {
                ForEach(WorkspacePermission.allCases, id: \.self) { Text($0.label).tag($0) }
            } label: {
                Label(tr("项目权限", "Project access"), systemImage: "lock.shield")
            }
            Hint(snapshot.permission.explanation)
        }
        .disabled(!snapshot.online)
        .padding(12)
    }
}
