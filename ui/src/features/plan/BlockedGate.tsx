/** Shown when a plan cannot go on by itself. A blocked one can keep what has already passed. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { RecoveryCard } from '../../components/RecoveryCard'
import { readAutomation } from '../../state/automation'
import type { PlanView } from '../../state/room-views'
import { approvePlan, canResume } from '../automation/automation-controls'
import { BLOCKED_NOTE, blockedReason, blockedTasks, retryBlockedTasks, rewritePlan, triedText } from './plan-recovery'
import { taskCardId } from './TaskGraphView'
import { t } from '../../i18n'

function titleOf(plan: PlanView): string {
  const { status } = plan
  if (canResume(plan)) {
    return status === 'stopped' ? t('计划已停止 · 可以继续执行') : t('计划未能继续 · 处理后可以继续执行')
  }
  if (blockedTasks(plan).length || status === 'blocked') return t('复核未通过 · 选择处理方式')
  return status === 'stopped' ? t('计划已停止 · 可以重新写方案') : t('计划未能完成 · 可以重新写方案')
}

const showTask = (id: string) =>
  document.getElementById(taskCardId(id))?.scrollIntoView({ behavior: 'smooth', block: 'center' })

export function BlockedGate({ plan, repo }: { plan: PlanView; repo: string }) {
  const studio = useStudio()
  const snapshot = useSnapshot()
  const { room, online } = snapshot
  const isSubmitting = useStudioState(({ submitting }) => submitting.has(room))
  const [note, setNote] = useRoomForm(BLOCKED_NOTE, '')
  const tasks = blockedTasks(plan)
  const isResumable = canResume(plan)
  return (
    <RecoveryCard
      key={room}
      id={BLOCKED_NOTE}
      title={titleOf(plan)}
      detail={blockedReason(plan)}
      tried={triedText(plan, readAutomation(snapshot))}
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
      placeholder={
        isResumable
          ? t('备注（可选）：重新写方案时的补充要求，继续执行不使用备注…')
          : t('备注（可选）：补充修改说明、实现要求或复核边界…')
      }
      disabled={!online || isSubmitting}
      onFix={tasks.length ? () => retryBlockedTasks(studio, room) : undefined}
      onResume={isResumable ? () => approvePlan(studio, room, repo, plan) : undefined}
      onRewrite={() => rewritePlan(studio, room, repo)}
    />
  )
}
