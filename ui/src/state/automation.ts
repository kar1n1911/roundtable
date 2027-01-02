/** Typed view over `metadata.automation`: the switch, how far the engine got by itself, and why. */
import type { RoomSnapshot } from '../protocol/types'
import { asNumber, asRecord, asText, asTextList } from './json-readers'

export type ReviewVerdict = 'OK' | 'OK_WITH_NOTES' | 'DISPUTE'

/** What a second model said about the draft before anyone approved it. */
export interface DraftReviewView {
  reviewer: string
  model: string
  verdict: ReviewVerdict
  notes: string
  /** The plan touches CI, release or deployment files, which only the user may approve. */
  sensitive: boolean
  specHash: string
}

export interface AutomationView {
  /** The switch of the open room. */
  enabled: boolean
  /** One setting for all rooms. */
  allowAutoApprove: boolean
  needsUser: boolean
  state: string
  phase: string
  taskId: string
  /** Number of the draft in progress: the first implementation is 1. */
  attempt: number
  attemptLimit: number
  repairsUsed: number
  repairLimit: number
  callsUsed: number
  elapsedMs: number
  draftReview: DraftReviewView | null
  approval: { by: string; reviewer: string } | null
  log: string[]
}

const VERDICTS: readonly string[] = ['OK', 'OK_WITH_NOTES', 'DISPUTE'] satisfies ReviewVerdict[]

function readReview(value: unknown): DraftReviewView | null {
  const review = asRecord(value)
  const verdict = asText(review?.verdict)
  if (!review || !VERDICTS.includes(verdict)) return null
  return {
    reviewer: asText(review.reviewer),
    model: asText(review.model),
    verdict: verdict as ReviewVerdict,
    notes: asText(review.notes),
    sensitive: review.sensitive === true,
    specHash: asText(review.specHash),
  }
}

export function readAutomation(snapshot: RoomSnapshot | null): AutomationView {
  const record = asRecord(snapshot?.metadata?.automation) ?? {}
  const approval = asRecord(record.approval)
  const count = (key: string, fallback = 0) => asNumber(record[key]) ?? fallback
  return {
    enabled: record.enabled === true,
    allowAutoApprove: record.allowAutoApprove === true,
    needsUser: record.needsUser === true,
    state: asText(record.state),
    phase: asText(record.phase),
    taskId: asText(record.taskId),
    attempt: count('attempt'),
    attemptLimit: count('attemptLimit', 2),
    repairsUsed: count('repairsUsed'),
    repairLimit: count('repairLimit', 8),
    callsUsed: count('callsUsed'),
    elapsedMs: count('elapsedMs'),
    draftReview: readReview(record.draftReview),
    approval: approval?.by ? { by: asText(approval.by), reviewer: asText(approval.reviewer) } : null,
    log: asTextList(record.log),
  }
}

/** True while the engine drafts, reviews, approves or runs the plan. */
export const isAdvancing = ({ state }: AutomationView): boolean => state === 'planning' || state === 'running'
