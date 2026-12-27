import SwiftUI

/// The menu bar window: what is running, what waits for the user, and the engine.
struct MenuBarPopover: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @AppStorage(VisualStyle.storageKey) private var style = VisualStyle.paper

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Heading("Roundtable", size: 15)
                Spacer()
                EngineBadge()
            }
            .padding(.horizontal, 14)
            .frame(height: 38)
            .liquidGlass(in: .capsule, tint: theme.surface.opacity(0.5))
            if let study = store.study, study.isActive { StudySummary(study: study) }
            let active = store.rooms.filter { store.statuses[$0.room] != nil }
            if active.isEmpty {
                Hint("没有进行中的工作，也没有等你决定的计划。")
            } else {
                VStack(spacing: 2) { ForEach(active) { RoomRow(entry: $0, status: store.statuses[$0.room]) } }
            }
            HStack {
                Label(style.name, systemImage: "paintpalette").foregroundStyle(theme.muted)
                Spacer()
                Picker("界面风格", selection: $style) {
                    ForEach(VisualStyle.allCases) { Text($0.name).tag($0) }
                }
                .labelsHidden()
                .fixedSize()
            }
            .padding(.horizontal, 14)
            .frame(height: 38)
            .liquidGlass(in: .capsule, tint: theme.surface.opacity(0.5))
            HStack(spacing: 8) {
                Button("打开主窗口") { AppDelegate.showMainWindow() }
                    .rtButton(.primary)
                Spacer()
                Button("退出 Roundtable") { NSApplication.shared.terminate(nil) }
                    .rtButton(.ghost)
            }
        }
        .padding(14)
        .frame(width: 320)
        .background { CanvasBackground() }
    }
}

struct EngineBadge: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        switch store.supervisor.status {
        case .online: Badge("引擎在线", \.good)
        case .starting: Badge("正在连接", \.info)
        case .stopped: Badge("未启动")
        case .failed: Badge("引擎离线", \.warn)
        }
    }
}

private struct StudySummary: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var study: StudyView

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack {
                WorkingDot()
                Text(Labels.phase(study.phase)).fontWeight(.medium)
                Spacer()
                ElapsedTime(study: study)
            }
            ProgressView(value: Double(study.published.count), total: Double(study.stages.count)).tint(theme.accent)
            Text(study.question.shortened(to: 60)).font(theme.small).foregroundStyle(theme.muted).lineLimit(2)
        }
        .card(padding: 11)
    }
}

private struct RoomRow: View {
    @Environment(StudioStore.self) private var store
    var entry: RoomListEntry
    var status: RoomStatus?

    var body: some View {
        Button {
            AppDelegate.showMainWindow()
            store.perform {
                try await store.selectRoom(entry.room)
                store.workspace = status == .studying ? .research : .plan
            }
        } label: {
            HStack {
                Text(entry.title).lineLimit(1)
                Spacer()
                if let status { StatusBadge(status: status) }
            }
            .padding(.vertical, 5)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}
