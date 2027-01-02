/** Turns a converged result into a code plan. */
import type { Studio } from '../../app/create-studio'
import type { RoomSnapshot, RunSnapshot } from '../../protocol/types'
import { isPlanning, readPlan, readStudy } from '../../state/room-views'
import { isAutomatic } from '../automation/automation-controls'
import { isReplaceable, runDraft } from '../plan/plan-drafting'
import { formTeam } from '../members/member-info'
import { splitAttachments } from './attachments'
import { t } from '../../i18n'

/** Limit of the engine for the idea behind a plan. */
const MAX_IDEA_LENGTH = 4000

/** Why no new plan can start right now, or null when one can. */
export function planObstacle(snapshot: RoomSnapshot): string | null {
  const plan = readPlan(snapshot)
  if (plan && !isReplaceable(plan)) return t('请先处理当前计划')
  if (isPlanning(snapshot)) return t('请先处理当前计划')
  return readStudy(snapshot)?.active ? t('独立研究结束后可生成或修订计划。') : null
}

/** The goal and the conclusion come first, so the limit only ever cuts the details. */
export function planIdea({ charter, delivery }: RunSnapshot): string {
  const { executiveSummary, unifiedMarkdown } = delivery.status
  const parts = [splitAttachments(charter.spec.goal).text, `${t('收敛结论')}\n${executiveSummary}`, `${t('统一结果')}\n${unifiedMarkdown}`]
  const characters = [...parts.join('\n\n').trim()]
  if (characters.length <= MAX_IDEA_LENGTH) return characters.join('')
  const note = `\n${t('（后文已省略）')}`
  return characters.slice(0, MAX_IDEA_LENGTH - note.length).join('') + note
}

/** Starts the draft and shows it. It runs once the user, or automatic mode if allowed, approves it. */
export function draftPlanFrom(studio: Studio, run: RunSnapshot, repo: string): void {
  const { store, navigate } = studio
  const goal = planIdea(run)
  const { room } = store.state
  navigate('plan')
  void studio.run(async () => {
    // Runs work without seats, but the engine drafts and executes plans only with them.
    if (!store.state.snapshot?.peers.some(({ paused }) => !paused)) await formTeam(studio)
    // The user may have moved on while the team was formed.
    if (store.state.room !== room) return
    await runDraft(studio, {
      action: 'generate_draft',
      room,
      repo,
      goal,
      test_runner: '',
      auto: isAutomatic(studio),
      source_run_id: run.runId,
    })
  })
}
