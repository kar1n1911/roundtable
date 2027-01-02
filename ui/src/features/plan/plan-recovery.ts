/** The two ways on after a plan did not pass, and which tasks they concern. */
import type { Studio } from '../../app/create-studio'
import type { AutomationView } from '../../state/automation'
import type { PlanView } from '../../state/room-views'
import { isAutomatic } from '../automation/automation-controls'
import { runDraft } from './plan-drafting'
import { t } from '../../i18n'

/** One note for either way, kept for each room until it is sent. */
export const BLOCKED_NOTE = 'plan-blocked-note'

const RECOVERABLE_STATUSES = new Set(['blocked', 'failed', 'stopped'])

export const needsRecovery = (plan: PlanView): boolean => RECOVERABLE_STATUSES.has(plan.status)

/** Tasks that wait for the user. A plan can also be stopped while one of its tasks is blocked. */
export function blockedTasks(plan: PlanView): string[] {
  if (plan.status !== 'blocked' && plan.status !== 'stopped') return []
  const ids = (plan.spec?.tasks ?? []).map(({ id }) => id)
  return ids.filter((id) => {
    const progress = plan.progress.get(id)
    return progress?.state === 'blocked' || progress?.awaitingDecision === true
  })
}

/** The page already shows `error` above the card. */
export function blockedReason(plan: PlanView): string {
  if (plan.status !== 'blocked') return ''
  if (plan.question.trim()) return plan.question
  if (plan.error) return ''
  const first = plan.progress.get(blockedTasks(plan)[0])
  return first?.decisionQuestion.trim() || first?.error || ''
}

/** What the team tried before the plan came to the user. Empty for plans without a record. */
export function triedText(plan: PlanView, { repairsUsed, repairLimit }: AutomationView): string {
  const attempts = blockedTasks(plan).reduce((sum, id) => sum + (plan.progress.get(id)?.attempts.length ?? 0), 0)
  if (!attempts) return ''
  return t('已尝试 {attempts} 稿，本计划返工 {used}/{limit} 次。', { attempts, used: repairsUsed, limit: repairLimit })
}

/** Other tasks build on the result of a task, so only one that nothing needs can be dropped. */
export const canDrop = (plan: PlanView, id: string): boolean =>
  blockedTasks(plan).includes(id) && !plan.spec?.tasks.some(({ deps }) => deps.includes(id))

const noteOf = ({ store }: Studio, room: string): string =>
  ((store.form(room, BLOCKED_NOTE) as string | undefined) ?? '').trim()

/** Keeps the integrated tasks. The engine hands the last objections and the note to worker and reviewer. */
export async function retryBlockedTasks(studio: Studio, room: string): Promise<void> {
  const note = noteOf(studio, room)
  await studio.controller.execute({
    domain: 'plan',
    payload: { action: 'decide_blocked_task', room, task_id: '*', choice: 'retry', note, auto: isAutomatic(studio) },
  })
  studio.store.clearSentText(room, BLOCKED_NOTE, note)
}

/** Unlike a change to a waiting draft, this needs no words: the engine knows what went wrong. */
export async function rewritePlan(studio: Studio, room: string, repo: string): Promise<void> {
  const note = noteOf(studio, room)
  const isRewritten = await runDraft(studio, { action: 'revise_draft', room, repo, change: note, auto: isAutomatic(studio) })
  if (isRewritten) studio.store.clearSentText(room, BLOCKED_NOTE, note)
}
