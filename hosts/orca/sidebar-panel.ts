/** Read-only status model behind Orca's sidebar panel and status bar item. */
import { PHASE_LABELS, PLAN_STATE_LABELS, ROOM_STATUS_LABELS } from '../../ui/src/features/labels'
import { DEFAULT_USER_NAME, type RoomSnapshot } from '../../ui/src/protocol/types'
import { isWaiting, planWait, studyWait, waitsOf } from '../../ui/src/state/quota'
import { planAttention, readPlan, readStudy } from '../../ui/src/state/room-views'
import { type Locale, resolveLocale, t } from '../../ui/src/i18n'

/** The Studio saves its language here, in the plugin's own store. */
export const LOCALE_KEY = 'rt-ui-locale'

/** Match Studio's system default for missing, unreadable or outdated preferences. */
export function sidebarLocale(stored: unknown): Locale {
  return stored === 'en' || stored === 'zh' ? stored : resolveLocale('system')
}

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
  const label = PHASE_LABELS[study.phase] + progress
  return studyWait(snapshot, study.round) ? `${ROOM_STATUS_LABELS.waiting} · ${label}` : label
}

function planLabel(snapshot: RoomSnapshot): string {
  const plan = readPlan(snapshot)
  if (!plan) return ''
  const isPaused = isWaiting(planWait(snapshot, plan)) && plan.status !== 'blocked'
  const label = isPaused ? ROOM_STATUS_LABELS.waiting : (PLAN_STATE_LABELS[plan.status] ?? plan.status)
  return `v${plan.version} ${label}`
}

function pendingDecisions(snapshot: RoomSnapshot): string[] {
  const pending: string[] = []
  const plan = readPlan(snapshot)
  const attention = planAttention(plan)
  if (plan && attention) pending.push(t('计划 v{version} {label}', { version: plan.version, label: ROOM_STATUS_LABELS[attention] }))
  for (const { state, who } of waitsOf(snapshot)) {
    if (state === 'needs_user') pending.push(t('{who} 额度已用完，需要你处理', { who }))
  }
  const reviews = snapshot.tasks.filter(
    (task) => task.state === 'review' && task.owner !== DEFAULT_USER_NAME,
  )
  if (reviews.length) pending.push(t('{count} 项任务待复核', { count: reviews.length }))
  if (readStudy(snapshot)?.seats.some((seat) => seat.needsRetry)) {
    pending.push(t('研究有成员需要重试'))
  }
  return pending
}

export function summarizeRoom(snapshot: RoomSnapshot): SidebarSummary {
  return {
    online: snapshot.online,
    projectName: snapshot.project?.name ?? t('无项目讨论'),
    enabledMembers: snapshot.peers.filter((member) => !member.paused).length,
    totalMembers: snapshot.peers.length,
    study: studyLabel(snapshot),
    plan: planLabel(snapshot),
    pending: pendingDecisions(snapshot),
  }
}

export function statusBarSummary(summary: SidebarSummary): StatusBarSummary {
  const count = summary.pending.length
  return {
    text: count ? t('圆桌 · {count} 项待处理', { count }) : t('圆桌'),
    tone: count ? 'warning' : 'neutral',
    tooltip: count ? summary.pending.join(t('、')) : t('打开圆桌主页面'),
  }
}
