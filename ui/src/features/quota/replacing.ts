/** Starting something new ends the work that waits for quota, so the user is asked first. */
import type { Studio } from '../../app/create-studio'
import { t } from '../../i18n'
import { hasWaitingRun, planWait } from '../../state/quota'
import { readPlan } from '../../state/room-views'

function ask({ confirm }: Studio, message: string, start: () => unknown): void {
  confirm({ message, confirmLabel: t('取消等待并开始'), tone: 'danger', onConfirm: start })
}

export function replacingRun(studio: Studio, start: () => unknown): unknown {
  if (!hasWaitingRun(studio.store.state.convergence)) return start()
  return ask(studio, t('有一次收敛正在等待额度。开始新的运行会取消它，已完成的部分不再继续。'), start)
}

export function replacingPlan(studio: Studio, start: () => unknown): unknown {
  const { snapshot } = studio.store.state
  if (!snapshot || !planWait(snapshot, readPlan(snapshot))) return start()
  return ask(studio, t('当前代码计划正在等待额度。起草新计划会取消它，未完成的部分不再继续。'), start)
}
