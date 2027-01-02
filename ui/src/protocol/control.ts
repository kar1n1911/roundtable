/** Convergence runs of the control plane, mirroring `crates/rt-control/src/crd.rs`. */
export interface ObjectMeta {
  kind: string
  name: string
  generation: number
  resourceVersion: number
}
export interface ApiResource<Spec, Status> { meta: ObjectMeta; spec: Spec; status: Status }

export interface RunSummary {
  runId: string
  title: string
  phase: CharterPhase
  startedAt: string
  finishedAt: string | null
  waiting?: RunWaiting
}

/** Why a run stands still. Its entry in `metadata.quotaWaits` tells when it goes on. */
export interface RunWaiting {
  waitId: string
  who: string
  /** The interrupted step. */
  stage: string
  since: string
  resetAtMs: number | null
}

export type CharterPhase = 'Idle' | 'Proposing' | 'ConvergingRfc' | 'ExecutingWork' | 'Unifying' | 'Completed' | 'Failed'
export type RunKind = 'goal' | 'idea' | 'project_analysis'
export interface CharterSpec {
  /** Runs of older engines have none. */
  kind?: RunKind
  title: string
  goal: string
  cwd: string
}
export interface CharterStatus {
  phase: CharterPhase
  observedGeneration: number
  startedAt: string
  finishedAt: string | null
}

export interface PeerNodeSpec {
  runtime: string
  model: string
  company: string
  role: string
}
export interface PeerNodeStatus {
  state: 'Ready' | 'Busy' | 'CoolingDown' | 'Degraded'
  activeLease: string | null
  completedCalls: number
  lastError: string | null
}

export interface ProposalSpec {
  peer: string
  company: string
  model: string
}
export interface ProposalStatus {
  phase: 'Pending' | 'Running' | 'Submitted' | 'Failed'
  thesis: string
  proposedTasks: string[]
  rawMarkdown: string
  durationMs: number
}

export type Verdict = 'OK' | 'DISPUTE'
export interface PeerCritique {
  reviewer: string
  reviewerCompany: string
  targetPeer: string
  verdict: Verdict
  agreements: string[]
  disputes: string[]
  rawText: string
  durationMs: number
}
export interface DisputeResolution {
  topic: string
  positions: string
  resolution: string
}
export interface RfcSpec {
  synthesizerCapable: string[]
}
export interface RfcStatus {
  phase: 'WaitingProposals' | 'Critiquing' | 'Synthesizing' | 'Ratified'
  critiques: PeerCritique[]
  agreements: string[]
  disputesResolved: DisputeResolution[]
  sharedContract: string
  synthesizedBy: string
  durationMs: number
}

export interface PeerConsult {
  fromPeer: string
  toPeer: string
  toWorkItem: string
  question: string
  /** Empty until the peer has answered. */
  reply: string
  durationMs: number
}
export interface WorkReview {
  reviewer: string
  reviewerCompany: string
  verdict: Verdict
  critique: string
  durationMs: number
}
export interface WorkAttempt {
  attempt: number
  worker: string
  workerCompany: string
  outputMarkdown: string
  durationMs: number
  review: WorkReview | null
}
export interface WorkItemSpec {
  title: string
  scope: string
  deps: string[]
  contract: string
}
export interface WorkItemStatus {
  phase: 'Open' | 'Claimed' | 'InProgress' | 'Consulting' | 'PeerReview' | 'RevisionNeeded' | 'Integrated'
  claimedBy: string | null
  reviewer: string | null
  consults: PeerConsult[]
  attempts: WorkAttempt[]
  finalMarkdown: string
}

export interface SectionLineage {
  heading: string
  sourceWorkItems: string[]
  verifiedBy: string[]
  resolvedDisputes: string[]
}
export interface DeliverySpec {
  unifyFormat: string
}
export interface DeliveryStatus {
  phase: 'Pending' | 'Unifying' | 'Completed'
  unifiedBy: string
  executiveSummary: string
  unifiedMarkdown: string
  lineage: SectionLineage[]
  durationMs: number
  /** Seats that ran out of quota while the other companies went on. */
  absentSeats?: string[]
}

export interface ControlEvent {
  seq: number
  at: string
  level: 'Normal' | 'Warning'
  reason: string
  kind: string
  object: string
  message: string
}

export type StageTargetKind = 'charter' | 'proposal' | 'rfc' | 'work_item' | 'delivery'
/** One answered question about a stage. `targetId` is the name of the object it is about. */
export interface StageExplanation {
  id: string
  targetKind: StageTargetKind
  targetId: string
  question: string
  answerMarkdown: string
  answeredBy: string
  company: string
  durationMs: number
  at: string
}

export type ProjectLifecycleState = 'idea_only' | 'untouched_project' | 'worked_project'
export interface ProjectBrief {
  room: string
  projectState: ProjectLifecycleState
  hasProject: boolean
  projectName: string | null
  projectPath: string | null
  gitBranch: string | null
  /** The engine scans for a few milliseconds only, so a large project may hold more. */
  fileCount: number
  manifests: string[]
  topEntries: string[]
  readmeSummary: string | null
  runCount: number
}

export type Charter = ApiResource<CharterSpec, CharterStatus>
export type PeerNode = ApiResource<PeerNodeSpec, PeerNodeStatus>
export type Proposal = ApiResource<ProposalSpec, ProposalStatus>
export type Rfc = ApiResource<RfcSpec, RfcStatus>
export type WorkItem = ApiResource<WorkItemSpec, WorkItemStatus>
export type Delivery = ApiResource<DeliverySpec, DeliveryStatus>

export interface RunSnapshot {
  /** Empty while the room has no runs. `nodes` then lists the seats that would take part. */
  runId: string
  running: boolean
  /** Set while the run waits for quota. `running` is then false and the phase stays. */
  waiting?: RunWaiting
  charter: Charter
  nodes: PeerNode[]
  proposals: Proposal[]
  rfc: Rfc
  workItems: WorkItem[]
  delivery: Delivery
  events: ControlEvent[]
  /** The next three are missing in runs of older engines. */
  parentRunId?: string | null
  /** The stage a revision started from, such as `work_item:wi-2`. */
  revisedTarget?: string | null
  explanations?: StageExplanation[]
}
