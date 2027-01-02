/**
 * Wire types shared with the Rust engine. Entities mirror `crates/rt-protocol/src/entities.rs`,
 * field for field; commands live in `commands.ts` and the RPC table in `rpc.ts`.
 */

/** Name the engine records for the local human operator (`DEFAULT_USER_NAME`). */
export const DEFAULT_USER_NAME = '用户'

export type WorkspacePermission = 'read' | 'workspace' | 'full'
export type MemberHealth = 'ok' | 'cooldown' | 'failed' | 'confirm'

export type RoleId =
  | 'theorist'
  | 'skeptic'
  | 'architect'
  | 'engineer'
  | 'auditor'
  | 'experimenter'
  | 'recorder'
  | 'researcher'
  | 'reviewer'
  | 'analyst'

export type EffortTier = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra' | 'persistent'

/** Serde's external tagging turns `EffortMode::Fixed(High)` into `{"fixed": "high"}`. */
export type EffortMode = 'auto' | 'default' | { fixed: EffortTier }

export interface ProjectRef {
  name: string
  path: string
}

/** Configuration and live status of one seat in a room. */
export interface MemberRecord {
  room: string
  who: string
  provider: string
  runtime: string
  role: RoleId
  /** Empty when the provider's default model is used. */
  model: string
  effort: EffortMode
  port?: number
  session?: string
  paused: boolean
  excluded: boolean
  health: MemberHealth
  state: string
  reason?: string
  /** Epoch milliseconds until which the seat is cooling down. */
  sleepUntil?: number
  /** Discussion turns the seat may still take for the current message. */
  credit: number
  cursor: number
}

/** One entry on the room's shared discussion and task timeline. */
export interface BoardEvent {
  seq: number
  who: string
  op: string
  body: string
  task: number | null
  /** UTC timestamp without a zone suffix, as SQLite stores it. */
  at: string
}

/** Lightweight task on the room's board, unrelated to plan tasks. */
export interface BoardTask {
  id: number
  title: string
  state: string
  owner: string | null
  result: string | null
}

export type StudyPhase = 'answer' | 'review' | 'verify' | 'summary' | 'done' | 'cancelled'
export type WorkflowMode = 'quick' | 'auto' | 'full'
export type ContinuationKind = 'ask' | 'experiment' | 'review' | 'revise'

/** The published stage a follow-up study starts from. */
export interface ContinuationSource {
  round: string
  phase: string
  kind: ContinuationKind
}

/** Reusable research workflow. An empty participant list and budget 0 mean "let Roundtable pick". */
export interface WorkflowTemplate {
  id: string
  builtin: boolean
  name: string
  brief: string
  requirement: string
  minFiles: number
  mode: WorkflowMode
  output: string
  participants: string[]
  budget: number
  recover: boolean
}

/** Plain text extracted from an attached file. */
export interface StudyMaterial {
  name: string
  text: string
  clipped: boolean
}

export interface PublishedDocument {
  label: string
  who: string
  body: string
}

/** `new` must fail before the change and pass after it; `keep` must pass both times. */
export interface ContractCheck {
  name: string
  expect: 'new' | 'keep'
  script: string
}

export interface PlanTaskSpec {
  id: string
  title: string
  acceptance: string
  owner: string
  /** Read-only inputs. */
  inputs: string[]
  /** Files the task may write. */
  files: string[]
  deps: string[]
  checks: ContractCheck[]
}

/** The specification a human approves. */
export interface PlanGraphSpec {
  goal: string
  constraints: string
  coordinator: string
  tasks: PlanTaskSpec[]
}

/** Everything a frontend needs to draw one room. */
export interface RoomSnapshot {
  room: string
  online: boolean
  permission: WorkspacePermission
  project: ProjectRef | null
  peers: MemberRecord[]
  events: BoardEvent[]
  tasks: BoardTask[]
  cursor: number
  activeStudyPhase: StudyPhase | null
  /** Untyped study and plan details. Read them only through `state/room-views.ts`. */
  metadata: Record<string, unknown>
}

export interface RoomListEntry {
  room: string
  project: ProjectRef | null
}

export interface StudyHistoryItem {
  round: string
  question: string
  phases: string[]
  source: ContinuationSource | null
}

/** `ProviderMetadata` plus the company its default model belongs to. */
export interface ProviderInfo {
  id: string
  label: string
  isNativeCli: boolean
  defaultRole: RoleId
  defaultEffort: EffortMode
  baseProfile: SkillProfile
  /** Serde writes `CompanyId::Other` as an object and the known companies as plain names. */
  company: 'OpenAi' | 'Anthropic' | 'Google' | 'Local' | { Other: string }
}

export type TaskKind = 'design' | 'implement' | 'docs' | 'review'

/** Strength (0 to 1), expected minutes and quota cost in percent, per kind of work. */
export interface SkillProfile {
  skill: Record<TaskKind, number>
  minutes: Record<TaskKind, number>
  cost: Record<TaskKind, number>
}

export interface ModelCatalog {
  ids: string[]
  /** Where the list came from, or why it could not be read. */
  source: string
  /** Effort tiers per model ID, when the provider reports them. */
  efforts?: Record<string, string[]>
}

export interface PlanDiffFile {
  path: string
  added: number
  removed: number
}

/** Unified Git patch of a delivered plan. */
export interface PlanDiffView {
  branch: string
  patch: string
  files: PlanDiffFile[]
}

/** An external IDE or CLI that can load Roundtable's MCP server. */
export interface McpTargetInfo {
  id: string
  label: string
  configPath: string
  installed: boolean
}

export * from './commands'
export * from './control'
export * from './providers'
export * from './quota'
export * from './rpc'
