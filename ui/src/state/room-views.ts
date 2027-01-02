/**
 * Typed views over `RoomSnapshot.metadata`, the one untyped part of the protocol.
 * Every field is optional on the wire. The data directory is shared with the 1.x plugin, so
 * its key names (`hash`, a plan nested under `spec.plan`, `status` rows) are accepted too.
 */
import type {
  ContinuationSource,
  PlanGraphSpec,
  PlanTaskSpec,
  RoomSnapshot,
  RunSummary,
  StudyPhase,
  WorkflowMode,
} from '../protocol/types'
import { readAutomation } from './automation'
import { type AttemptWork, type WorkloadShare, readAttemptWork, readWorkload } from './plan-workload'
import { isWaiting, planWait, studyWait, waitsOf } from './quota'
import {
  asNumber,
  asRecord,
  asRecords,
  asText,
  asTextList,
  type JsonRecord,
} from './json-readers'

export interface StudySeatView {
  who: string
  state: string
  reason: string
  attempts: number
  needsRetry: boolean
  /** The answer of this stage is in. */
  submitted: boolean
  /** When the account of a resting seat returns, if known. */
  resetAtMs: number | null
}

export interface StudyView {
  round: string
  question: string
  phase: StudyPhase
  active: boolean
  mode: WorkflowMode
  submitted: number | null
  total: number | null
  calls: number | null
  elapsedSeconds: number | null
  staffing: string
  /** Stages whose documents are public. */
  published: string[]
  seats: StudySeatView[]
  source: ContinuationSource | null
}

/** One draft of a task, as `repairs.rs` records it. */
export interface PlanTaskAttempt {
  attempt: number
  /** `integrated`, `failed` or `interrupted`. */
  state: string
  /** What kind of failure it was, such as `test` or `review`. */
  kind: string
  error: string
  calls: number
  elapsedMs: number
  work: AttemptWork[]
}

export interface PlanTaskProgress {
  state: string
  worker: string
  reviewer: string
  error: string
  feedback: string
  /** Number of the latest draft, counted from 1. Starts again when the user decides to go on. */
  attempt: number
  attempts: PlanTaskAttempt[]
  /** Suggestions of the reviewer that did not keep the task from passing. */
  notes: string[]
  /** Set when the user has to choose between retrying and dropping the task. */
  awaitingDecision: boolean
  decisionQuestion: string
}

export interface PlanBranchView {
  name: string
  commit: string
  state: string
  /** Present when the branch can still be fast-forwarded into the checked-out branch. */
  target: string
}

export interface PlanView {
  version: number
  status: string
  specHash: string
  originalIdea: string
  question: string
  error: string
  notice: string
  summary: string
  forecast: string
  workload: WorkloadShare[]
  spec: PlanGraphSpec | null
  progress: Map<string, PlanTaskProgress>
  branch: PlanBranchView | null
}

const FINISHED_PHASES = new Set<StudyPhase>(['done', 'cancelled'])

function readSource(value: unknown): ContinuationSource | null {
  const record = asRecord(value)
  return record?.round ? (record as unknown as ContinuationSource) : null
}

function readStudySeat(record: JsonRecord): StudySeatView {
  const state = asText(record.state)
  return {
    who: asText(record.who),
    state,
    reason: asText(record.reason),
    attempts: asNumber(record.attempts) ?? 0,
    needsRetry: state === '需重试' || state === 'failed',
    submitted: record.submitted === true,
    resetAtMs: asNumber(record.resetAtMs),
  }
}

export function readStudy(snapshot: RoomSnapshot): StudyView | null {
  const record = asRecord(snapshot.metadata?.study)
  const phase = (asText(record?.phase) || snapshot.activeStudyPhase) as StudyPhase | null
  if (!phase) return null
  const study = record ?? {}
  const workflow = asRecord(study.workflow)
  return {
    round: asText(study.round),
    question: asText(study.question),
    phase,
    active: !FINISHED_PHASES.has(phase),
    mode: (asText(workflow?.mode ?? study.mode) || 'auto') as WorkflowMode,
    submitted: asNumber(study.submitted),
    total: asNumber(study.total),
    calls: asNumber(study.calls),
    elapsedSeconds: asNumber(study.elapsed ?? study.elapsedSeconds),
    staffing: asText(study.staffing),
    published: asTextList(study.revealed ?? study.published),
    seats: asRecords(study.seats ?? study.status).map(readStudySeat),
    source: readSource(study.source),
  }
}

function readTaskSpec(record: JsonRecord): PlanTaskSpec {
  return {
    id: asText(record.id),
    title: asText(record.title),
    acceptance: asText(record.acceptance),
    owner: asText(record.owner),
    inputs: asTextList(record.inputs),
    files: asTextList(record.files),
    deps: asTextList(record.deps),
    checks: asRecords(record.checks).map((check) => ({
      name: asText(check.name),
      expect: check.expect === 'keep' ? 'keep' : 'new',
      script: asText(check.script),
    })),
  }
}

function readPlanSpec(value: unknown): PlanGraphSpec | null {
  const outer = asRecord(value)
  const spec = asRecord(outer?.plan) ?? outer
  if (!spec || !Array.isArray(spec.tasks)) return null
  return {
    goal: asText(spec.goal),
    constraints: asText(spec.constraints),
    coordinator: asText(spec.coordinator),
    tasks: asRecords(spec.tasks).map(readTaskSpec),
  }
}

function readAttempt(record: JsonRecord): PlanTaskAttempt {
  return {
    attempt: asNumber(record.attempt) ?? 0,
    state: asText(record.state),
    kind: asText(record.kind),
    error: asText(record.error),
    calls: asNumber(record.calls) ?? 0,
    elapsedMs: asNumber(record.elapsedMs) ?? 0,
    work: readAttemptWork(record.work),
  }
}

function readTaskProgress(record: JsonRecord): PlanTaskProgress {
  return {
    state: asText(record.state),
    worker: asText(record.worker),
    reviewer: asText(record.reviewer),
    error: asText(record.error),
    feedback: asText(record.feedback),
    attempt: asNumber(record.attempt) ?? 0,
    attempts: asRecords(record.attempts).map(readAttempt),
    notes: asTextList(record.notes),
    awaitingDecision: (record.decide ?? record.awaitingDecision) === true,
    decisionQuestion: asText(record.question),
  }
}

function readBranch(value: unknown): PlanBranchView | null {
  const branch = asRecord(value)
  if (!branch?.name) return null
  return {
    name: asText(branch.name),
    commit: asText(branch.commit),
    state: asText(branch.state),
    target: asText(branch.target),
  }
}

export function readPlan(snapshot: RoomSnapshot): PlanView | null {
  const plan = asRecord(snapshot.metadata?.plan)
  if (!plan) return null
  const outerSpec = asRecord(plan.spec)
  const progress = asRecords(plan.tasks).map(
    (task) => [asText(task.id), readTaskProgress(task)] as const,
  )
  return {
    version: asNumber(plan.version) ?? 0,
    status: asText(plan.status),
    specHash: asText(plan.specHash ?? plan.spec_hash ?? plan.hash),
    originalIdea: asText(plan.goal),
    question: asText(plan.question ?? outerSpec?.question),
    error: asText(plan.error),
    notice: asText(plan.notice),
    summary: asText(plan.summary),
    forecast: asText(asRecord(plan.forecast)?.text ?? plan.forecast),
    workload: readWorkload(plan.workload),
    spec: readPlanSpec(plan.spec),
    progress: new Map(progress),
    branch: readBranch(plan.branch),
  }
}

/** False while the study waits for quota, because the room is free until it goes on. */
export function isStudying(snapshot: RoomSnapshot): boolean {
  const study = readStudy(snapshot)
  return study?.active === true && !studyWait(snapshot, study.round)
}

/** A running study or plan locks the discussion and the task board. */
export function isRoomBusy(snapshot: RoomSnapshot): boolean {
  return isStudying(snapshot) || readPlan(snapshot)?.status === 'running'
}

/**
 * While a plan is drafted, discussion goes on but members and new studies have to wait. A draft the
 * engine is about to approve by itself still has the status `draft`, but does not wait for the user.
 */
export function isPlanning(snapshot: RoomSnapshot): boolean {
  return readPlan(snapshot)?.status === 'planning' || readAutomation(snapshot).state === 'planning'
}

/** What the plan needs from the user. */
export type PlanAttention = 'draft' | 'blocked' | 'mergeable'
/** The room without a project, where ideas start. The engine always has it. */
export const IDEA_ROOM = 'main'

/** Only one run works at a time, but an older one may be on screen meanwhile. */
export const hasActiveRun = (runs: RunSummary[]): boolean =>
  runs.some(({ finishedAt, phase, waiting }) => !finishedAt && !waiting && !['Idle', 'Completed', 'Failed'].includes(phase))

export type RoomStatus = PlanAttention | 'studying' | 'planning' | 'running' | 'waiting'

/** What is going on in the room, or null. `ROOM_STATUS_LABELS` has the texts. */
export function roomStatus(snapshot: RoomSnapshot): RoomStatus | null {
  if (isStudying(snapshot)) return 'studying'
  const plan = readPlan(snapshot)
  if (isPlanning(snapshot)) return 'planning'
  if (plan?.status === 'running') return 'running'
  const wait = planWait(snapshot, plan)
  const attention = plan?.status !== 'blocked' && isWaiting(wait) ? null : planAttention(plan)
  if (attention) return attention
  const waits = waitsOf(snapshot)
  if (waits.some(({ state }) => state === 'needs_user')) return 'blocked'
  return waits.length ? 'waiting' : null
}

export function planAttention(plan: PlanView | null): PlanAttention | null {
  if (plan?.status === 'draft') return 'draft'
  if (plan?.status === 'blocked') return 'blocked'
  if (plan?.status === 'done' && plan.branch?.state === 'open') return 'mergeable'
  return null
}
