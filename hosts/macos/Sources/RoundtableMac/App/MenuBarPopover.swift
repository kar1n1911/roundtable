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
            ProviderLink()
            if let study = store.study, store.studyWait == nil, study.isActive { StudySummary(study: study) }
            Button {
                AppDelegate.showMainWindow()
                store.workspace = .convergence
            } label: {
                Label(Workspace.convergence.title, systemImage: Workspace.convergence.symbol)
            }.rtButton(.ghost)
            ForEach(store.liveControls.keys.sorted(), id: \.self) { room in
                Button {
                    AppDelegate.showMainWindow()
                    store.perform {
                        try await store.selectRoom(room)
                        store.workspace = .convergence
                        try await store.selectControl(nil)
                    }
                } label: {
                    HStack {
                        WorkingDot()
                        Text(store.roomTitle(room))
                        Text(store.liveControls[room] ?? "").lineLimit(1).foregroundStyle(theme.muted)
                    }
                }.buttonStyle(.plain)
            }
            let active = store.rooms.filter { store.statuses[$0.room] != nil }
            if active.isEmpty && store.liveControls.isEmpty {
                Hint(tr("没有进行中的工作，也没有等你决定的计划。", "No active work or pending decisions."))
            } else {
                VStack(spacing: 2) { ForEach(active) { RoomRow(entry: $0, status: store.statuses[$0.room]) } }
            }
            HStack {
                Label(tr("风格", "Style"), systemImage: "paintpalette").foregroundStyle(theme.muted)
                Spacer()
                Picker(tr("界面风格", "Visual Style"), selection: $style) {
                    ForEach(VisualStyle.allCases) { Text($0.name).tag($0) }
                }
                .labelsHidden()
                .fixedSize()
            }
            .padding(.horizontal, 14)
            .frame(height: 38)
            .liquidGlass(in: .capsule, tint: theme.surface.opacity(0.5))
            HStack(spacing: 8) {
                Button(tr("打开主窗口", "Open Window")) { AppDelegate.showMainWindow() }
                    .rtButton(.primary)
                Spacer()
                Button(tr("退出 Roundtable", "Quit Roundtable")) { NSApplication.shared.terminate(nil) }
                    .rtButton(.ghost)
            }
        }
        .padding(14)
        .frame(width: 370)
        .background { CanvasBackground() }
    }
}

struct EngineBadge: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        switch store.supervisor.status {
        case .online: Badge(tr("引擎在线", "Engine online"), \.good)
        case .starting: Badge(tr("正在连接", "Connecting"), \.info)
        case .stopped: Badge(tr("未启动", "Stopped"))
        case .failed: Badge(tr("引擎离线", "Engine offline"), \.warn)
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
                // Studies are managed in the archive, runs and waiting plans in the studio.
                let waits = store.snapshot?.quotaWaits ?? []
                let isStudy = status == .studying || store.studyWait != nil
                let isRun = status == .waiting || waits.contains { $0.kind == .converge }
                store.workspace = isStudy || isRun ? .convergence : .plan
                store.isArchiveOpen = isStudy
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
