/** Runs plan drafts, which take minutes, without tying the user to the room they belong to. */
import type { Studio } from '../../app/create-studio'
import type { PlanCommand } from '../../protocol/types'
import { errorMessage } from '../../state/errors'
import type { PlanView } from '../../state/room-views'
import { roomTitle } from '../labels'
import { t } from '../../i18n'

/** Statuses after which a new goal may replace the plan. A draft is revised instead. */
const REPLACEABLE_STATUSES = new Set(['done', 'cancelled', 'stopped', 'failed', 'blocked'])

export const isReplaceable = (plan: PlanView): boolean => REPLACEABLE_STATUSES.has(plan.status)

type DraftCommand = Extract<PlanCommand, { action: 'generate_draft' | 'revise_draft' }>

/** Rooms whose draft the user is stopping: its failure is then expected. */
const stopping = new Set<string>()

/** Names the project when the user has moved on to another one. */
function addressed({ store }: Studio, room: string, text: string): string {
  if (room === store.state.room) return text
  const entry = store.state.rooms.find((candidate) => candidate.room === room)
  return t('{room}：{text}', { room: entry ? roomTitle(entry) : room, text })
}

/** Resolves to true when a draft was produced and to false when the user stopped it. */
export async function runDraft(studio: Studio, payload: DraftCommand): Promise<boolean> {
  const { controller, notify, store } = studio
  const { room } = payload
  try {
    await controller.execute({ domain: 'plan', payload })
  } catch (error) {
    if (!stopping.has(room)) throw new Error(addressed(studio, room, errorMessage(error)))
    notify(addressed(studio, room, t('已停止起草')))
    return false
  } finally {
    stopping.delete(room)
  }
  if (room !== store.state.room) notify(addressed(studio, room, payload.auto ? t('草案已生成') : t('草案已生成，等待批准')))
  return true
}

export async function stopDraft({ controller, store }: Studio, room: string): Promise<void> {
  // A draft started elsewhere has no `runDraft` here that would clear the mark.
  if (store.state.drafting.has(room)) stopping.add(room)
  try {
    await controller.execute({ domain: 'plan', payload: { action: 'stop', room } })
  } catch (error) {
    stopping.delete(room)
    throw error
  }
  // Otherwise `runDraft` is still waiting for its answer and reports the stop itself.
  if (!store.state.drafting.has(room)) stopping.delete(room)
}
