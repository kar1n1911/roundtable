import SwiftUI

/// Sidebar, the active workspace and the seat inspector.
struct MainWindowView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        @Bindable var store = store
        NavigationSplitView {
            SidebarView()
                .navigationSplitViewColumnWidth(min: 210, ideal: 236, max: 320)
        } detail: {
            WorkspaceDetail()
                .safeAreaInset(edge: .top, spacing: 0) { LiveIsland() }
                .frame(minWidth: 480, maxWidth: .infinity, maxHeight: .infinity)
                .background { CanvasBackground() }
                .toolbarBackground(theme.canvas, for: .windowToolbar)
        }
        .inspector(isPresented: $store.isInspectorOpen) {
            SeatInspectorView()
                .background { ColumnBackground() }
                .inspectorColumnWidth(min: 220, ideal: 256, max: 340)
        }
        .toolbar { MainToolbar() }
        .overlay(alignment: .top) { ToastView() }
        .overlay {
            if store.isPaletteOpen { CommandPaletteView().transition(.opacity) }
        }
        .animation(.spring(duration: 0.22), value: store.isPaletteOpen)
        .confirmation($store.confirmation)
        .sheet(isPresented: $store.isCreatingProject) { NewProjectSheet() }
        .frame(minWidth: 860, minHeight: 560)
        .onAppear {
            AppDelegate.openMainWindow = { openWindow(id: RoundtableMacApp.mainWindow) }
        }
    }
}

private struct WorkspaceDetail: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        if let snapshot = store.snapshot {
            Group {
                switch store.workspace {
                case .convergence: ConvergenceWorkspaceView()
                case .research: ResearchWorkspaceView(snapshot: snapshot)
                case .plan: PlanWorkspaceView(snapshot: snapshot)
                case .discussion: DiscussionWorkspaceView(snapshot: snapshot)
                case .tasks: TasksBoardView(snapshot: snapshot)
                case .history: HistoryWorkspaceView()
                case .members: MembersWorkspaceView(snapshot: snapshot)
                }
            }
            // Every room gets its own view state.
            .id(snapshot.room)
        } else {
            EngineStatusView()
        }
    }
}

/// Shown until the first room has loaded.
private struct EngineStatusView: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        if case .failed(let reason) = store.supervisor.status {
            ContentUnavailableView {
                Label(tr("没有连接到圆桌引擎", "Engine disconnected"), systemImage: "bolt.horizontal.circle")
            } description: {
                Text(reason).textSelection(.enabled)
            } actions: {
                ActionButton(tr("重新连接", "Reconnect"), symbol: "arrow.clockwise", kind: .primary) {
                    try await store.supervisor.ensureRunning()
                    try await store.loadAll()
                }
            }
        } else {
            ProgressView(tr("正在连接圆桌引擎…", "Connecting to Roundtable…"))
        }
    }
}

private struct ToastView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        ZStack {
            if let toast = store.toast {
                HStack(spacing: 8) {
                    Image(systemName: toast.isError ? "exclamationmark.triangle" : "checkmark.circle")
                        .foregroundStyle(toast.isError ? theme.danger.ink : theme.good.ink)
                    Text(toast.text).lineLimit(5).textSelection(.enabled)
                    Button(tr("关闭提示", "Dismiss"), systemImage: "xmark") { store.toast = nil }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.plain)
                        .foregroundStyle(theme.muted)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .liquidGlass(in: .rect(cornerRadius: 18), tint: theme.surface.opacity(0.6))
                .frame(maxWidth: 560)
                .padding(.top, store.isRoomLocked ? 56 : 10)
                .transition(.move(edge: .top).combined(with: .opacity))
                .task(id: toast.id) {
                    // Errors stay long enough to read and copy.
                    try? await Task.sleep(for: .seconds(toast.isError ? 12 : 4))
                    if !Task.isCancelled, store.toast?.id == toast.id { store.toast = nil }
                }
            }
        }
        .animation(.spring(duration: 0.3), value: store.toast)
    }
}

extension View {
    /// Asks before a consequential action and runs it when confirmed.
    func confirmation(_ request: Binding<ConfirmRequest?>) -> some View {
        modifier(ConfirmationModifier(request: request))
    }
}

private struct ConfirmationModifier: ViewModifier {
    @Environment(StudioStore.self) private var store
    @Binding var request: ConfirmRequest?

    func body(content: Content) -> some View {
        let isPresented = Binding(get: { request != nil }, set: { if !$0 { request = nil } })
        content.alert(request?.title ?? "", isPresented: isPresented, presenting: request) { request in
            Button(tr("取消", "Cancel"), role: .cancel) {}
            Button(request.actionLabel, role: request.isDestructive ? .destructive : nil) {
                store.perform(request.action)
            }
        } message: {
            Text($0.message)
        }
    }
}
