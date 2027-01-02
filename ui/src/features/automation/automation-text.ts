/** One line about what the engine does by itself, and its log in the language of the interface. */
import { engineText } from '../../state/errors'
import { type AutomationView, type ReviewVerdict, isAdvancing } from '../../state/automation'
import type { PlanTaskProgress } from '../../state/room-views'
import { AUTOMATION_PHASE_LABELS, FAILURE_LABELS, PLAN_STATE_LABELS, VERDICT_LABELS, joinParts } from '../labels'
import { t } from '../../i18n'

function phaseText(view: AutomationView): string {
  const { phase, attempt, attemptLimit } = view
  if (phase === 'repairing') return t('自动修复 {attempt}/{limit}', { attempt: Math.max(0, attempt - 1), limit: Math.max(0, attemptLimit - 1) })
  return AUTOMATION_PHASE_LABELS[phase] ?? ''
}

function usageText({ repairsUsed, repairLimit, callsUsed }: AutomationView): string {
  return joinParts(
    repairsUsed > 0 && t('返工 {used}/{limit}', { used: repairsUsed, limit: repairLimit }),
    callsUsed > 0 && t('调用 {count} 次', { count: callsUsed }),
  )
}

/** Empty when there is nothing to say yet. */
export function statusLine(view: AutomationView): string {
  if (!isAdvancing(view)) return usageText(view)
  const hasTask = view.state === 'running' && view.phase !== 'baseline'
  return joinParts(phaseText(view), hasTask && view.taskId, usageText(view))
}

/** Who let the plan run. */
export function approvalText({ approval }: AutomationView): string {
  if (!approval) return ''
  if (approval.by !== 'auto') return t('由你批准')
  return t('自动批准 · {reviewer} 独立审稿通过，草案和基线未变，不含 CI 或部署配置', { reviewer: approval.reviewer })
}

/** The engine logs attempts as `id 第 2 稿 Test` and reviews as `name [OK] notes`. */
export function logText(line: string): string {
  const attempt = /^(\S+) 第 (\d+) 稿 (\w+)$/.exec(line)
  if (attempt) {
    const [, id, number, kind] = attempt
    return t('{id} 第 {number} 稿：{kind}', { id, number, kind: FAILURE_LABELS[kind.toLowerCase()] ?? kind })
  }
  const review = /^(.+?) \[(OK|OK_WITH_NOTES|DISPUTE)\]\s*([^]*)$/.exec(line)
  if (review) {
    const [, reviewer, verdict, notes] = review
    return joinParts(t('{reviewer}：{verdict}', { reviewer, verdict: VERDICT_LABELS[verdict as ReviewVerdict] }), notes)
  }
  return engineText(line)
}

/** A second or later draft is a repair, which `working` alone does not tell. */
export function taskStateLabel({ state, attempt }: PlanTaskProgress): string {
  if (state === 'working' && attempt > 1) return t('修复中 · 第 {number} 稿', { number: attempt })
  return PLAN_STATE_LABELS[state] ?? state
}
