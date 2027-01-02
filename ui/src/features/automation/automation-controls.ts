/** The switch, the setting, and what both mean for the commands of a plan. */
import type { Studio } from '../../app/create-studio'
import { readAutomation } from '../../state/automation'
import type { PlanView } from '../../state/room-views'
import { t } from '../../i18n'

/** Every plan command the user gives while the switch is on lets the engine go on by itself. */
export const isAutomatic = ({ store }: Studio): boolean => readAutomation(store.state.snapshot).enabled

export function setAutoMode({ controller, store }: Studio, enabled: boolean): Promise<void> {
  const { room } = store.state
  return controller.execute({ domain: 'workspace', payload: { action: 'set_auto_mode', room, enabled } })
}

/** Giving up the approval needs a confirmation. Taking it back does not. */
export function requestAutoApprove(studio: Studio, allowed: boolean): unknown {
  const { controller, store, confirm } = studio
  const { room } = store.state
  const save = () =>
    controller.execute({
      domain: 'workspace',
      payload: { action: 'set_auto_mode', room, allow_auto_approve: allowed },
    })
  if (!allowed) return save()
  return confirm({
    message: t(
      '目前还没有系统级沙箱。模型编写的检查脚本和项目测试会以你的本机权限运行，可以访问本机文件和网络。成员可以读取项目中已跟踪的源码并发送给对应模型。开启后，所有启用自动模式的项目中，只有独立审稿通过并满足安全条件的草案才会免人工批准。最终合入仍由你决定。',
    ),
    confirmLabel: t('允许免人工批准'),
    tone: 'danger',
    onConfirm: save,
  })
}

/** The engine keeps finished tasks and the used budget as long as the branch of the plan is unfinished. */
export function canResume(plan: PlanView): boolean {
  const isHalted = plan.status === 'stopped' || plan.status === 'blocked'
  const hasBlockedTask = [...plan.progress.values()].some(({ state }) => state === 'blocked')
  return isHalted && plan.specHash !== '' && plan.branch?.state === 'building' && !hasBlockedTask
}

/** Stopped halfway. Without a way back to it, the finished tasks would be forgotten. */
export const isHalfway = (plan: PlanView | null): boolean =>
  plan?.status === 'stopped' && plan.branch?.state === 'building'

/** Approves exactly the version and hash on screen. The same command resumes a plan that stopped. */
export function approvePlan(studio: Studio, room: string, repo: string, plan: PlanView): Promise<void> {
  return studio.controller.execute({
    domain: 'plan',
    payload: {
      action: 'approve',
      room,
      repo,
      version: plan.version,
      spec_hash: plan.specHash,
      auto: isAutomatic(studio),
    },
  })
}
