/** Read-only status model behind Orca's sidebar panel and status bar item. */
import { PHASE_LABELS, PLAN_STATE_LABELS } from '../../ui/src/features/labels'
import { DEFAULT_USER_NAME, type RoomSnapshot } from '../../ui/src/protocol/types'
import { planAttention, readPlan, readStudy } from '../../ui/src/state/room-views'

export interface SidebarSummary {
  online: boolean
  projectName: string
  enabledMembers: number
  totalMembers: number
  /** Current study stage, or an empty string when no study is running. */
  study: string
  plan: string
  /** Decisions only the user can make. */
  pending: string[]
}

export interface StatusBarSummary {
  text: string
  tone: 'neutral' | 'warning'
  tooltip: string
}

export const OFFLINE_SUMMARY: SidebarSummary = {
  online: false,
  projectName: '',
  enabledMembers: 0,
  totalMembers: 0,
  study: '',
  plan: '',
  pending: [],
}

function studyLabel(snapshot: RoomSnapshot): string {
  const study = readStudy(snapshot)
  if (!study?.active) return ''
  const progress = study.total === null ? '' : ` ${study.submitted ?? 0} / ${study.total}`
  return PHASE_LABELS[study.phase] + progress
}

function pendingDecisions(snapshot: RoomSnapshot): string[] {
  const pending: string[] = []
  const plan = readPlan(snapshot)
  const attention = planAttention(plan)
  if (plan && attention) pending.push(`计划 v${plan.version} ${attention}`)
  const reviews = snapshot.tasks.filter(
    (task) => task.state === 'review' && task.owner !== DEFAULT_USER_NAME,
  )
  if (reviews.length) pending.push(`${reviews.length} 项任务待复核`)
  if (readStudy(snapshot)?.seats.some((seat) => seat.needsRetry)) {
    pending.push('研究有成员需要重试')
  }
  return pending
}

export function summarizeRoom(snapshot: RoomSnapshot): SidebarSummary {
  const plan = readPlan(snapshot)
  return {
    online: snapshot.online,
    projectName: snapshot.project?.name ?? '无项目讨论',
    enabledMembers: snapshot.peers.filter((member) => !member.paused).length,
    totalMembers: snapshot.peers.length,
    study: studyLabel(snapshot),
    plan: plan ? `v${plan.version} ${PLAN_STATE_LABELS[plan.status] ?? plan.status}` : '',
    pending: pendingDecisions(snapshot),
  }
}

export function statusBarSummary(summary: SidebarSummary): StatusBarSummary {
  const count = summary.pending.length
  return {
    text: count ? `圆桌 · ${count} 项待处理` : '圆桌',
    tone: count ? 'warning' : 'neutral',
    tooltip: count ? summary.pending.join('、') : '打开圆桌主页面',
  }
}
