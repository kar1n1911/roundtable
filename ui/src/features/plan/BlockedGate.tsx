/** Shown when a plan cannot go on by itself. A blocked one can keep what has already passed. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { RecoveryCard } from '../../components/RecoveryCard'
import { engineText } from '../../state/errors'
import type { PlanView } from '../../state/room-views'
import { BLOCKED_NOTE, blockedReason, blockedTasks, retryBlockedTasks, rewritePlan } from './plan-recovery'
import { taskCardId } from './TaskGraphView'
import { t } from '../../i18n'

function titleOf(status: string): string {
  if (status === 'blocked') return t('复核未通过 · 选择处理方式')
  return status === 'stopped' ? t('计划已停止 · 可以重新写方案') : t('计划未能完成 · 可以重新写方案')
}

const showTask = (id: string) =>
  document.getElementById(taskCardId(id))?.scrollIntoView({ behavior: 'smooth', block: 'center' })

export function BlockedGate({ plan, repo }: { plan: PlanView; repo: string }) {
  const studio = useStudio()
  const { room, online } = useSnapshot()
  const isSubmitting = useStudioState(({ submitting }) => submitting.has(room))
  const [note, setNote] = useRoomForm(BLOCKED_NOTE, '')
  const tasks = blockedTasks(plan)
  return (
    <RecoveryCard
      key={room}
      id={BLOCKED_NOTE}
      title={titleOf(plan.status)}
      detail={engineText(blockedReason(plan))}
      items={
        tasks.length > 0 &&
        tasks.map((id) => (
          <button key={id} type="button" className="chip hover:text-accent" onClick={() => showTask(id)}>
            {id}
          </button>
        ))
      }
      note={note}
      onNoteChange={setNote}
      placeholder={t('备注（可选）：补充修改说明、实现要求或复核边界…')}
      disabled={!online || isSubmitting}
      onFix={tasks.length ? () => retryBlockedTasks(studio, room) : undefined}
      onRewrite={() => rewritePlan(studio, room, repo)}
    />
  )
}
