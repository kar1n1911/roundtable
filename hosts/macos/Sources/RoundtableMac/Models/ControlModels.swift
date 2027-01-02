struct ObjectMeta: Codable, Equatable, Sendable {
    let kind: String
    let name: String
    let generation: UInt64
    let resourceVersion: UInt64
}

struct ApiResource<Spec: Codable & Equatable & Sendable, Status: Codable & Equatable & Sendable>: Codable, Equatable, Sendable, Identifiable {
    let meta: ObjectMeta
    let spec: Spec
    let status: Status
    var id: String { meta.name }
}

typealias Charter = ApiResource<CharterSpec, CharterStatus>
struct CharterSpec: Codable, Equatable, Sendable {
    let title: String
    let goal: String
    let cwd: String
    let kind: String?
}

struct CharterStatus: Codable, Equatable, Sendable {
    let phase: String
    let observedGeneration: UInt64
    let startedAt: String
    let finishedAt: String?
}

typealias PeerNode = ApiResource<PeerNodeSpec, PeerNodeStatus>
struct PeerNodeSpec: Codable, Equatable, Sendable {
    let runtime: String
    let model: String
    let company: String
    let role: String
}

struct PeerNodeStatus: Codable, Equatable, Sendable {
    let state: String
    let activeLease: String?
    let completedCalls: Int
    let lastError: String?
}

typealias Proposal = ApiResource<ProposalSpec, ProposalStatus>
struct ProposalSpec: Codable, Equatable, Sendable {
    let peer: String
    let company: String
    let model: String
}

struct ProposalStatus: Codable, Equatable, Sendable {
    let phase: String
    let thesis: String
    let proposedTasks: [String]
    let rawMarkdown: String
    let durationMs: UInt64
}

struct PeerCritique: Codable, Equatable, Sendable {
    let reviewer: String
    let reviewerCompany: String
    let targetPeer: String
    let verdict: String
    let agreements: [String]
    let disputes: [String]
    let rawText: String
    let durationMs: UInt64
}

struct DisputeResolution: Codable, Equatable, Sendable {
    let topic: String
    let positions: String
    let resolution: String
}

typealias Rfc = ApiResource<RfcSpec, RfcStatus>
struct RfcSpec: Codable, Equatable, Sendable {
    let synthesizerCapable: [String]
}

struct RfcStatus: Codable, Equatable, Sendable {
    let phase: String
    let critiques: [PeerCritique]
    let agreements: [String]
    let disputesResolved: [DisputeResolution]
    let sharedContract: String
    let synthesizedBy: String
    let durationMs: UInt64
}

struct PeerConsult: Codable, Equatable, Sendable {
    let fromPeer: String
    let toPeer: String
    let toWorkItem: String
    let question: String
    let reply: String
    let durationMs: UInt64
}

struct WorkReview: Codable, Equatable, Sendable {
    let reviewer: String
    let reviewerCompany: String
    let verdict: String
    let critique: String
    let durationMs: UInt64
}

struct WorkAttempt: Codable, Equatable, Sendable {
    let attempt: Int
    let worker: String
    let workerCompany: String
    let outputMarkdown: String
    let durationMs: UInt64
    let review: WorkReview?
}

typealias WorkItem = ApiResource<WorkItemSpec, WorkItemStatus>
struct WorkItemSpec: Codable, Equatable, Sendable {
    let title: String
    let scope: String
    let deps: [String]
    let contract: String
}

struct WorkItemStatus: Codable, Equatable, Sendable {
    let phase: String
    let claimedBy: String?
    let reviewer: String?
    let consults: [PeerConsult]
    let attempts: [WorkAttempt]
    let finalMarkdown: String
}

struct SectionLineage: Codable, Equatable, Sendable {
    let heading: String
    let sourceWorkItems: [String]
    let verifiedBy: [String]
    let resolvedDisputes: [String]
}

typealias Delivery = ApiResource<DeliverySpec, DeliveryStatus>
struct DeliverySpec: Codable, Equatable, Sendable {
    let unifyFormat: String
}

struct DeliveryStatus: Codable, Equatable, Sendable {
    let phase: String
    let unifiedBy: String
    let executiveSummary: String
    let unifiedMarkdown: String
    let lineage: [SectionLineage]
    let durationMs: UInt64
    /// Seats that were left out for lack of quota.
    var absentSeats: [String]?
}

struct ControlEvent: Codable, Equatable, Sendable {
    let seq: UInt64
    let at: String
    let level: String
    let reason: String
    let kind: String
    let object: String
    let message: String
}

struct RunSummary: Codable, Equatable, Sendable {
    let runId: String
    let title: String
    let phase: String
    let startedAt: String
    let finishedAt: String?
    var waiting: RunWaiting?
}

struct RunSnapshot: Codable, Equatable, Sendable {
    let runId: String
    let running: Bool
    let charter: Charter
    let nodes: [PeerNode]
    let proposals: [Proposal]
    let rfc: Rfc
    let workItems: [WorkItem]
    let delivery: Delivery
    let events: [ControlEvent]
    let explanations: [StageExplanation]?
    let parentRunId: String?
    let revisedTarget: String?
    /// Set while the run waits for quota. It is not running then.
    var waiting: RunWaiting?
}

struct ProjectBrief: Decodable, Equatable, Sendable {
    let room: String
    let projectState: String
    let hasProject: Bool
    let projectName: String?
    let projectPath: String?
    let gitBranch: String?
    let fileCount: Int
    let manifests: [String]
    let topEntries: [String]
    let readmeSummary: String?
    let runCount: Int
}

struct StageExplanation: Codable, Equatable, Sendable, Identifiable {
    let id: String
    let targetKind: String
    let targetId: String
    let question: String
    let answerMarkdown: String
    let answeredBy: String
    let company: String
    let durationMs: UInt64
    let at: String
}

struct MaterializedProject: Decodable, Equatable, Sendable {
    let room: String
    let project: ProjectRef
    let runId: String
}
