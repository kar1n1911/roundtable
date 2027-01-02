/** Shown when a plan cannot go on by itself. A blocked one can keep what has already passed. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { RecoveryCard } from '../../components/RecoveryCard'
import { readAutomation } from '../../state/automation'
import type { PlanView } from '../../state/room-views'
import { approvePlan, canResume } from '../automation/automation-controls'
import { BLOCKED_NOTE, blockedReason, blockedTasks, retryBlockedTasks, rewritePlan, triedText } from './plan-recovery'
import { t } from '../../i18n'

function titleOf(plan: PlanView): string {
  const { status } = plan
  if (canResume(plan)) {
    return status === 'stopped' ? t('计划已停止 · 可以继续执行') : t('计划未能继续 · 处理后可以继续执行')
  }
  if (blockedTasks(plan).length || status === 'blocked') return t('复核未通过 · 选择处理方式')
  return status === 'stopped' ? t('计划已停止 · 可以重新写方案') : t('计划未能完成 · 可以重新写方案')
}

interface BlockedGateProps {
  plan: PlanView
  repo: string
  onShowTask(id: string): void
}

export function BlockedGate({ plan, repo, onShowTask }: BlockedGateProps) {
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
          <button key={id} type="button" className="chip hover:text-accent" onClick={() => onShowTask(id)}>
            {id}
          </button>
        ))
      }
      notice={
        isResumable
          ? t('已完成的任务会保留。继续后，成员可以读取项目中已跟踪的源码，但只能修改所列文件。旧工作树中未确认的文件会另行保存，不计入交付。')
          : tasks.length
            ? t('重试时，成员可以读取项目中已跟踪的源码，但只能修改所列文件。')
            : undefined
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
