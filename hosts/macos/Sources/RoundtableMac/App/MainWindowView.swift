import SwiftUI

/// The projects on the left, the open one on the right.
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
                .frame(minWidth: 480, maxWidth: .infinity, maxHeight: .infinity)
                // Scrolled text ends below the toolbar, while the canvas goes on behind it.
                .clipped()
                .background { CanvasBackground() }
                .toolbarBackground(.hidden, for: .windowToolbar)
        }
        .toolbar { MainToolbar() }
        .overlay(alignment: .top) { ToastView() }
        .overlay {
            if store.isPaletteOpen { CommandPaletteView().transition(.opacity) }
        }
        .animation(.spring(duration: 0.22), value: store.isPaletteOpen)
        .confirmation($store.confirmation, in: .main)
        .sheet(isPresented: $store.isCreatingProject) { NewProjectSheet() }
        .sheet(isPresented: $store.isArchiveOpen) { ArchiveSheet().environment(store).themedRoot() }
        .acceptsProjectsAndFiles()
        .frame(minWidth: 860, maxWidth: .infinity, minHeight: 560, maxHeight: .infinity)
        .background { MainWindowAccessor() }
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
                case .plan: PlanWorkspaceView(snapshot: snapshot)
                }
            }
            // Every room, and every new idea, gets its own view state.
            .id("\(snapshot.room):\(store.ideaVisits)")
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

struct ToastView: View {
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
                .padding(.top, 10)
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
    func confirmation(_ request: Binding<ConfirmRequest?>, in place: ConfirmPlace) -> some View {
        modifier(ConfirmationModifier(request: request, place: place))
    }
}

private struct ConfirmationModifier: ViewModifier {
    @Environment(StudioStore.self) private var store
    @Binding var request: ConfirmRequest?
    var place: ConfirmPlace

    func body(content: Content) -> some View {
        let isPresented = Binding(get: { request?.place == place }, set: { if !$0, request?.place == place { request = nil } })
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
