/** Which board actions the user may take on a task. The engine enforces the same rules. */
import { type BoardTask, DEFAULT_USER_NAME, type TaskBoardOp } from '../../protocol/types'
import { localizedLabels } from '../../i18n'

export const TASK_STATE_LABELS: Readonly<Record<string, string>> = localizedLabels({
  open: '待领取',
  working: '进行中',
  review: '待复核',
  done: '已完成',
})

export const TASK_OP_LABELS = localizedLabels<TaskBoardOp>({
  claim: '领取',
  release: '退回',
  submit: '提交',
  approve: '通过',
  reject: '需修改',
  reclaim: '收回',
  close: '关闭',
})

export function availableTaskOps(task: BoardTask): TaskBoardOp[] {
  const isMine = task.owner === DEFAULT_USER_NAME
  switch (task.state) {
    case 'open':
      return ['claim', 'close']
    case 'working':
      return isMine ? ['submit', 'release', 'close'] : ['reclaim', 'close']
    case 'review':
      // Nobody reviews their own work.
      return isMine ? ['reclaim', 'close'] : ['approve', 'reject', 'reclaim', 'close']
    default:
      return []
  }
}
