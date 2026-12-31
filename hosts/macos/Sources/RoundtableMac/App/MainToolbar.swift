import SwiftUI

struct MainToolbar: ToolbarContent {
    @Environment(StudioStore.self) private var store
    @State private var isStyleOpen = false

    var body: some ToolbarContent {
        ToolbarItem(placement: .navigation) { Breadcrumb() }
        // SwiftUI turns this into the native flexible space. Without it the actions move to the left.
        ToolbarItem { Spacer() }
        ToolbarItem(placement: .primaryAction) { AccessBadge() }
        ToolbarItem(placement: .primaryAction) { ProviderLink(compact: true) }
        ToolbarItemGroup(placement: .primaryAction) {
            Button(tr("命令面板", "Command Palette"), systemImage: "magnifyingglass") { store.isPaletteOpen.toggle() }
                .help(tr("搜索或跳转 ⌘K", "Search or jump ⌘K"))
            Button(tr("刷新", "Refresh"), systemImage: "arrow.clockwise") { store.perform(store.refresh) }
                .help(tr("刷新当前房间 ⇧⌘R", "Refresh room ⇧⌘R"))
            Button(tr("外观", "Appearance"), systemImage: "paintpalette") { isStyleOpen.toggle() }
                .help(tr("切换外观", "Change appearance"))
                .popover(isPresented: $isStyleOpen, arrowEdge: .bottom) {
                    ScrollView {
                        VStack(spacing: 12) {
                            StyleGallery()
                            AppearanceControls()
                        }.padding(16)
                    }.frame(width: 520, height: 480).themedPopover()
                }
        }
    }
}

private struct Breadcrumb: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        HStack(spacing: 7) {
            if store.workspace == .plan {
                Button { store.workspace = .convergence } label: { title.contentShape(.rect) }
                    .buttonStyle(.plain)
                    .help(tr("返回工作台 ⌘[", "Back to Studio ⌘["))
                Image(systemName: "chevron.right").imageScale(.small).foregroundStyle(theme.muted)
                    .accessibilityHidden(true)
                Text(store.workspace.title).foregroundStyle(theme.muted).lineLimit(1)
            } else {
                title.help(store.project?.path ?? tr("还没有项目", "No project yet"))
            }
            ConnectionBadge()
        }
        .padding(.horizontal, 6)
    }

    private var title: some View {
        Text(store.room.isEmpty ? "Roundtable" : store.roomTitle(store.room))
            .font(theme.heading(14))
            .lineLimit(1)
    }
}

/// Silent while everything is normal.
private struct ConnectionBadge: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        if store.submitting.contains(store.room) {
            Badge(tr("处理中", "Sending"), \.info)
        } else if !store.isOnline {
            Badge(tr("离线", "Offline"), \.warn)
        }
    }
}

/// Members may write here. The permission itself is changed in the settings.
private struct AccessBadge: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        if let snapshot = store.snapshot, snapshot.project != nil, snapshot.permission != .read {
            SettingsTabButton(tab: .seats) {
                Badge(snapshot.permission.label, snapshot.permission == .full ? \.danger : \.warn)
            }
            .buttonStyle(.plain)
            .help(snapshot.permission.explanation)
        }
    }
}

/// Opens the settings at one page.
struct SettingsTabButton<Label: View>: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.openSettings) private var openSettings
    var tab: SettingsTab
    @ViewBuilder var label: Label

    var body: some View {
        Button {
            store.selectedSettingsTab = tab
            NSApp.activate()
            openSettings()
        } label: {
            label
        }
    }
}
