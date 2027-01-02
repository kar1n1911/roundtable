import Observation
import SwiftUI

/// What the main window shows of the open project.
enum Workspace: String, CaseIterable, Identifiable {
    case convergence, plan

    var id: String { rawValue }

    var title: String {
        switch self {
        case .convergence: tr("工作台", "Studio")
        case .plan: tr("代码计划", "Code Plan")
        }
    }

    var symbol: String {
        switch self {
        case .convergence: "arrow.triangle.merge"
        case .plan: "point.3.connected.trianglepath.dotted"
        }
    }
}

/// A question about a stage whose answer is on its way.
struct PendingQuestion: Equatable {
    var stage: StageTarget
    var text: String
}

struct Toast: Equatable, Identifiable {
    var id = UUID()
    var text: String
    var isError = false
}

/// The window or sheet that asks. Another one may be closed or covered.
enum ConfirmPlace { case main, settings, archive }

/// Asked before an action that loses content, spends quota or sends material out.
struct ConfirmRequest: Identifiable {
    let id = UUID()
    var title: String
    var message: String
    var actionLabel: String
    var isDestructive = false
    var place = ConfirmPlace.main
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
    /// Accounts without quota, shown with the providers in the settings.
    var restingAccounts: [AccountCooldown] = []
    @ObservationIgnored var providerListVersion = 0
    @ObservationIgnored var forceProbePending = false
    @ObservationIgnored var forcingProbe = false
    var selectedSettingsTab = SettingsTab.providers
    var providerError: String?
    var savingProviders: Set<String> = []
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
    var projectBrief: ProjectBrief?
    var controlRuns: [RunSummary] = []
    var controlSnapshot: RunSnapshot?
    var selectedControlRunId: String?
    /// The user is about to write a new idea, so a finished run stays closed. A run in progress ends this.
    var isNewIdea = false
    /// Rises when the user asks for a new idea in the open idea room, which resets the page.
    var ideaVisits = 0
    var previousIdea: (text: String, files: [Attachment])?
    var liveControls: [String: String] = [:]
    var controlPending: Set<String> = []
    /// Stopping and explaining have their own sets, so that a slow answer never keeps a run from being stopped.
    var stoppingControls: Set<String> = []
    var explaining: Set<String> = []
    var asking: [String: PendingQuestion] = [:]
    @ObservationIgnored var explainTasks: [String: Task<RunSnapshot, any Error>] = [:]
    @ObservationIgnored var controlVersions: [String: Int] = [:]
    /// The round open in the history, and the stage to show first.
    var openedRound: String?
    var openedPhase: String?
    var toast: Toast?
    var confirmation: ConfirmRequest?
    var isPaletteOpen = false
    var isArchiveOpen = false
    var isCreatingProject = false

    /// Rises with every room switch and command, so older reads cannot overwrite newer data.
    @ObservationIgnored var snapshotVersion = 0
    @ObservationIgnored var navigationVersion = 0
    @ObservationIgnored let background = Coalescer()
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
    var projectRooms: [RoomListEntry] { RoomListEntry.projects(rooms) }
    /// Research reports of 1.x, or an unfinished study started elsewhere, which is managed there.
    var hasArchive: Bool { !history.isEmpty || study?.isActive == true }
    var canStart: Bool { isOnline && !controlRunning && !controlPending.contains(room) && !seatChoice.hasNobody }
    var seatChoice: SeatChoice {
        SeatChoice(members: snapshot?.peers ?? [], providers: providerStatuses, leftOut: draft.leftOut)
    }

    /// True while a plan is drafted for the open room, from here or from anywhere else.
    var isDrafting: Bool {
        drafting.contains(room) || plan?.status == "planning" || automation.state == "planning"
    }
    /// A running study or plan locks the discussion and the task board.
    var isRoomBusy: Bool { snapshot?.isStudying == true || plan?.status == "running" }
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

    /// Writes only a changed value. Observation redraws the window for every write, and most polls bring nothing new.
    func update<Value: Equatable>(_ field: ReferenceWritableKeyPath<StudioStore, Value>, _ value: Value) {
        if self[keyPath: field] != value { self[keyPath: field] = value }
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
