/** Carries a converged result over to the plan page. */
import type { Studio } from '../../app/create-studio'
import type { RoomSnapshot, RunSnapshot } from '../../protocol/types'
import { readPlan, readStudy } from '../../state/room-views'
import { isReplaceable } from '../plan/plan-drafting'
import { t } from '../../i18n'

/** Limit of the engine for the idea behind a plan. */
const MAX_IDEA_LENGTH = 4000

/** Why the plan page has no form for a new idea right now, or null when it has one. */
export function planObstacle(snapshot: RoomSnapshot): string | null {
  const plan = readPlan(snapshot)
  if (plan && !isReplaceable(plan)) return t('请先处理当前计划')
  return readStudy(snapshot)?.active ? t('独立研究结束后可生成或修订计划。') : null
}

function planIdea({ charter, delivery }: RunSnapshot): string {
  const idea = `${charter.spec.goal}\n\n${t('收敛结论')}\n${delivery.status.executiveSummary}`
  return idea.trim().slice(0, MAX_IDEA_LENGTH)
}

/** Only fills in the form. Drafting costs quota, so the user starts it after reading the idea. */
export function draftPlanFrom(studio: Studio, run: RunSnapshot): void {
  const { store, navigate, confirm } = studio
  const { room } = store.state
  const idea = planIdea(run)
  const open = () => {
    store.setForm(room, 'plan', idea)
    navigate('plan')
  }
  const unsent = store.form(room, 'plan')
  if (typeof unsent !== 'string' || !unsent.trim() || unsent === idea) return open()
  confirm({
    message: t('计划页还有未提交的想法，用收敛结论替换它？'),
    confirmLabel: t('替换'),
    onConfirm: open,
  })
}
