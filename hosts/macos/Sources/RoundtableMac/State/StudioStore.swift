import Observation
import SwiftUI

/// The seven views of the main window.
enum Workspace: String, CaseIterable, Identifiable {
    case convergence, research, plan, discussion, tasks, history, members

    var id: String { rawValue }

    var title: String {
        switch self {
        case .convergence: tr("收敛 · 统一", "Convergence")
        case .research: tr("想法 · 盲审", "Research")
        case .plan: tr("计划 · 交付", "Plans & Delivery")
        case .discussion: tr("讨论 · 协同", "Discussion")
        case .tasks: tr("任务看板", "Task Board")
        case .history: tr("研究历史", "History")
        case .members: tr("成员与接入", "Members & Integrations")
        }
    }

    var symbol: String {
        switch self {
        case .convergence: "arrow.triangle.merge"
        case .research: "lightbulb"
        case .plan: "point.3.connected.trianglepath.dotted"
        case .discussion: "bubble.left.and.bubble.right"
        case .tasks: "rectangle.split.3x1"
        case .history: "clock.arrow.circlepath"
        case .members: "person.2"
        }
    }

    var shortcut: KeyEquivalent {
        KeyEquivalent(Character(String(Self.allCases.firstIndex(of: self)! + 1)))
    }
}

struct Toast: Equatable, Identifiable {
    var id = UUID()
    var text: String
    var isError = false
}

/// Asked before an action that loses content, spends quota or sends material out.
struct ConfirmRequest: Identifiable {
    let id = UUID()
    var title: String
    var message: String
    var actionLabel: String
    var isDestructive = false
    var action: @MainActor () async throws -> Void
}

/// State of the main window. Loading lives in `StudioStore+Loading`, commands in `StudioStore+Commands`.
@MainActor
@Observable
final class StudioStore {
    let supervisor: DaemonSupervisor
    @ObservationIgnored private let transport: (any RpcTransport)?
    @ObservationIgnored var notifier: any StatusNotifier

    var rooms: [RoomListEntry] = []
    var room = ""
    var snapshot: RoomSnapshot?
    var statuses: [String: RoomStatus] = [:]
    var providers: [ProviderInfo] = []
    var providerStatuses: [ProviderStatus] = []
    var isProbingProviders = false
    var selectedSettingsTab = SettingsTab.providers
    var providerError: String?
    var savingProviders: Set<String> = []
    var workflows: [WorkflowTemplate] = []
    var history: [StudyHistoryItem] = []
    /// Rooms with a short command, a draft, or a stop under way.
    var submitting: Set<String> = []
    var drafting: Set<String> = []
    /// Rooms whose draft the user is stopping: its failure is then expected.
    var stoppingDrafts: Set<String> = []
    private var drafts: [String: RoomDraft] = [:]
    /// When this app first saw a round. The engine does not report the elapsed time.
    var firstSeen: [String: Date] = [:]

    var workspace = Workspace.convergence
    var controlRuns: [RunSummary] = []
    var controlSnapshot: RunSnapshot?
    var selectedControlRunId: String?
    var liveControls: [String: String] = [:]
    var controlPending: Set<String> = []
    @ObservationIgnored var controlVersions: [String: Int] = [:]
    /// The round open in the history, and the stage to show first.
    var openedRound: String?
    var openedPhase: String?
    var toast: Toast?
    var confirmation: ConfirmRequest?
    var isPaletteOpen = false
    var isInspectorOpen = true
    var isCreatingProject = false

    /// Rises with every room switch and command, so older reads cannot overwrite newer data.
    @ObservationIgnored var snapshotVersion = 0
    @ObservationIgnored var navigationVersion = 0
    /// Published stages never change, so each is fetched once.
    @ObservationIgnored var reports: [String: [PublishedDocument]] = [:]

    init(
        supervisor: DaemonSupervisor, transport: (any RpcTransport)? = nil,
        notifier: any StatusNotifier = SystemNotifier()
    ) {
        self.supervisor = supervisor
        self.transport = transport
        self.notifier = notifier
    }

    var rpc: RpcClient { RpcClient(transport: transport ?? HttpTransport(port: supervisor.port)) }

    var project: ProjectRef? { snapshot?.project }
    var isOnline: Bool { snapshot?.online == true }
    var study: StudyView? { snapshot.flatMap(StudyView.init) }
    var plan: PlanView? { snapshot.flatMap(PlanView.init) }

    /// True while a plan is drafted for the open room, from here or from anywhere else.
    var isDrafting: Bool { drafting.contains(room) || plan?.status == "planning" }
    /// A running study or plan locks the discussion and the task board.
    var isRoomBusy: Bool { study?.isActive == true || plan?.status == "running" }
    /// Members and new studies also wait for a draft.
    var isRoomLocked: Bool { isRoomBusy || isDrafting }

    /// Unsent input of the open room. It survives switching rooms and views.
    var draft: RoomDraft {
        get { drafts[room] ?? RoomDraft() }
        set { drafts[room] = newValue }
    }

    func updateDraft(in room: String, _ change: (inout RoomDraft) -> Void) {
        change(&drafts[room, default: RoomDraft()])
    }

    /// Empties a field after sending, unless the user has typed something new meanwhile.
    func clearSent(_ field: WritableKeyPath<RoomDraft, String>, _ sent: String, in room: String) {
        updateDraft(in: room) { if $0[keyPath: field].trimmed == sent { $0[keyPath: field] = "" } }
    }

    func roomTitle(_ room: String) -> String {
        rooms.first { $0.room == room }?.title ?? room
    }

    func notify(_ text: String) { toast = Toast(text: text) }

    func report(_ error: any Error) {
        guard !(error is CancellationError) else { return }
        toast = Toast(text: error.localizedDescription, isError: true)
    }

    /// Runs an action from a control and shows its error, if any.
    func perform(_ action: @escaping @MainActor () async throws -> Void) {
        Task {
            do { try await action() } catch { report(error) }
        }
    }
}
