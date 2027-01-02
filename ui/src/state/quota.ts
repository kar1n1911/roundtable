/** Typed view over `metadata.quotaWaits`: the work of a room that waits for quota. */
import type { QuotaLimit, QuotaWait, RoomSnapshot, RunSnapshot, RunSummary, WaitKind, WaitState } from '../protocol/types'
import { type JsonRecord, asNumber, asRecords, asText, asTextList } from './json-readers'

const KINDS: readonly string[] = ['draft', 'plan', 'study', 'converge'] satisfies WaitKind[]
const STATES: readonly string[] = ['waiting', 'resuming', 'needs_user'] satisfies WaitState[]

function readWait(record: JsonRecord): QuotaWait[] {
  const [id, kind, state] = [asText(record.id), asText(record.kind), asText(record.state)]
  if (!id || !KINDS.includes(kind)) return []
  return [
    {
      id,
      kind: kind as WaitKind,
      // A state from a newer engine is left to the user.
      state: STATES.includes(state) ? (state as WaitState) : 'needs_user',
      room: asText(record.room),
      target: asText(record.target),
      stage: asText(record.stage),
      taskId: asText(record.taskId) || null,
      who: asText(record.who),
      quotaKey: asText(record.quotaKey),
      window: (asText(record.window) || 'unknown') as QuotaLimit['window'],
      resetAtMs: asNumber(record.resetAtMs),
      source: (asText(record.source) || 'unknown') as QuotaLimit['source'],
      billing: record.billing === true,
      resumeAtMs: asNumber(record.resumeAtMs),
      reason: asText(record.reason),
      kept: asTextList(record.kept),
      waits: asNumber(record.waits) ?? 0,
      firstWaitMs: asNumber(record.firstWaitMs) ?? 0,
    },
  ]
}

/** Empty for engines that do not wait for quota. */
export const waitsOf = (snapshot: RoomSnapshot): QuotaWait[] =>
  asRecords(snapshot.metadata?.quotaWaits).flatMap(readWait)

/** Null when the engine does not have the setting. */
export function autoResume(snapshot: RoomSnapshot): boolean | null {
  const value = snapshot.metadata?.autoResumeQuota
  return typeof value === 'boolean' ? value : null
}

interface PlanState {
  version: number
  status: string
}

/** The wait that explains why the plan, or the next draft of it, does not move. */
export function planWait(snapshot: RoomSnapshot, plan: PlanState | null): QuotaWait | null {
  if (plan && ['planning', 'running'].includes(plan.status)) return null
  const waits = waitsOf(snapshot)
  const isHalted = plan?.status === 'stopped' || plan?.status === 'blocked'
  return (
    waits.find(({ kind }) => kind === 'draft') ??
    waits.find(({ kind, target }) => kind === 'plan' && isHalted && target === String(plan.version)) ??
    null
  )
}

export const studyWait = (snapshot: RoomSnapshot, round: string): QuotaWait | null =>
  waitsOf(snapshot).find(({ kind, target }) => kind === 'study' && target === round) ?? null

/** Null for a moment after a change, because run and room are read separately. */
export function runWait(snapshot: RoomSnapshot, { runId, waiting }: RunSnapshot): QuotaWait | null {
  if (!waiting) return null
  const waits = waitsOf(snapshot).filter(({ kind }) => kind === 'converge')
  return waits.find(({ id }) => id === waiting.waitId) ?? waits.find(({ target }) => target === runId) ?? null
}

/** True while nobody has to do anything. */
export const isWaiting = (wait: QuotaWait | null): boolean => wait !== null && wait.state !== 'needs_user'

/** A new run ends the one that waits. */
export const hasWaitingRun = ({ run, runs }: { run: RunSnapshot | null; runs: RunSummary[] }): boolean =>
  run?.waiting !== undefined || runs.some(({ waiting }) => waiting)
