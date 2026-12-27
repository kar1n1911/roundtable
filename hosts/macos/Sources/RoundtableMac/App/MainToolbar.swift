import SwiftUI

struct MainToolbar: ToolbarContent {
    @Environment(StudioStore.self) private var store
    @State private var isStyleOpen = false

    var body: some ToolbarContent {
        ToolbarItem(placement: .navigation) { Breadcrumb() }
        ToolbarItem { Spacer() }
        ToolbarItemGroup(placement: .primaryAction) {
            Button("命令面板", systemImage: "magnifyingglass") { store.isPaletteOpen.toggle() }
                .help("搜索或跳转 ⌘K")
            Button("刷新", systemImage: "arrow.clockwise") { store.perform(store.refresh) }
                .help("刷新当前房间 ⇧⌘R")
            Button("界面风格", systemImage: "paintpalette") { isStyleOpen.toggle() }
                .help("切换界面风格")
                .popover(isPresented: $isStyleOpen, arrowEdge: .bottom) {
                    StyleGallery().padding(16).frame(width: 460).themedPopover()
                }
            Button("席位栏", systemImage: "sidebar.trailing") { store.isInspectorOpen.toggle() }
                .help("显示或隐藏席位栏 ⌥⌘I")
        }
    }
}

private struct Breadcrumb: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        HStack(spacing: 7) {
            Text(store.room.isEmpty ? "Roundtable" : store.roomTitle(store.room))
                .font(theme.heading(14))
                .lineLimit(1)
            Text(store.workspace.title).foregroundStyle(theme.muted).lineLimit(1)
            ConnectionBadge()
        }
        .padding(.horizontal, 6)
        .help(store.project?.path ?? "无项目讨论室")
    }
}

private struct ConnectionBadge: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        if store.submitting.contains(store.room) {
            Badge("处理中", \.info)
        } else if store.isOnline {
            Badge("在线", \.good)
        } else {
            Badge("离线", \.warn)
        }
    }
}
