/** Labels and formatting shared by several pages. */
import type {
  ContinuationKind,
  ContinuationSource,
  EffortMode,
  EffortTier,
  RoleId,
  RoomListEntry,
  WorkspacePermission,
} from '../protocol/types'
import type { RoomStatus } from '../state/room-views'
import type { StudioTab } from '../state/store'
import { getActiveLocale, localizedLabels, t } from '../i18n'

export const TAB_LABELS = localizedLabels<StudioTab>({
  convergence: '收敛 · 统一',
  research: '想法 · 盲审',
  plan: '计划 · 交付',
  discussion: '讨论 · 协同',
  tasks: '任务看板',
  history: '研究历史',
  members: '成员与接入',
})

/** What the user decides on comes first. */
export const TAB_ORDER: StudioTab[] = [
  'convergence',
  'research',
  'plan',
  'discussion',
  'tasks',
  'history',
  'members',
]

export function roomTitle(entry: RoomListEntry): string {
  if (entry.project) return entry.project.name
  return entry.room === 'main' ? t('无项目讨论') : entry.room
}

export const PHASE_LABELS: Readonly<Record<string, string>> = localizedLabels({
  answer: '独立作答',
  review: '交叉审查',
  verify: '分歧复核',
  summary: '综合报告',
  done: '已完成',
  cancelled: '已取消',
})

export const CONTINUATION_LABELS = localizedLabels<ContinuationKind>({
  ask: '追问',
  experiment: '补充实验',
  review: '二次审查',
  revise: '修订',
})

export const ROLE_LABELS = localizedLabels<RoleId>({
  researcher: '研究员',
  reviewer: '审稿人',
  analyst: '分析员',
  theorist: '数学研究员',
  skeptic: '数学审稿人',
  architect: '架构师',
  engineer: '工程师',
  auditor: '独立审查员',
  experimenter: '实验分析员',
  recorder: '研究助手',
})

export const PERMISSION_LABELS = localizedLabels<WorkspacePermission>({
  read: '只读',
  workspace: '工作区读写',
  full: '完全访问',
})

/** Short state of a room, for the project list and the navigation. */
export const ROOM_STATUS_LABELS = localizedLabels<RoomStatus>({
  studying: '盲审中',
  planning: '起草中',
  running: '执行中',
  draft: '待批准',
  blocked: '需处理',
  mergeable: '待合入',
})

export const PLAN_STATE_LABELS: Readonly<Record<string, string>> = localizedLabels({
  planning: '起草中',
  draft: '待批准',
  running: '执行中',
  blocked: '受阻',
  cancelled: '已停止',
  stopped: '已停止',
  failed: '起草失败',
  done: '已交付',
  pending: '待依赖',
  waiting: '上游受阻',
  consulting: '咨询中',
  claimed: '已领取',
  working: '实现中',
  testing: '测试中',
  review: '审查中',
  approved: '已通过',
  integrated: '已集成',
  replaced: '已拆分',
  dropped: '已放弃',
})

const EFFORT_LABELS = localizedLabels<EffortTier | 'auto' | 'default'>({
  auto: '自动',
  default: '模型默认',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: 'Max',
  ultra: 'Ultra',
  persistent: '持续',
})

export const EFFORT_TIERS: EffortTier[] = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
]

/** Flat form of an effort mode, for select controls and team files. */
export function effortKey(effort: EffortMode): string {
  return typeof effort === 'string' ? effort : effort.fixed
}

export function effortFromKey(key: string): EffortMode {
  if (key === 'auto' || key === 'default') return key
  const tier = EFFORT_TIERS.find((candidate) => candidate === key)
  return tier ? { fixed: tier } : 'auto'
}

export function effortLabel(key: string): string {
  return EFFORT_LABELS[key as EffortTier] ?? key
}

/** `auto` never exceeds the high tier; anything above has to be picked by hand. */
export function effortOptions(supportedTiers?: string[]): { value: string; label: string }[] {
  const tiers = supportedTiers?.length ? supportedTiers : EFFORT_TIERS
  return ['auto', 'default', ...tiers].map((key) => ({ value: key, label: effortLabel(key) }))
}

export function phaseLabel(phase: string): string {
  return PHASE_LABELS[phase] ?? phase
}

export function shortRound(round: string): string {
  return round.slice(0, 8)
}

export function sourceLabel(source: ContinuationSource): string {
  const kind = CONTINUATION_LABELS[source.kind]
  return `${kind} · ${shortRound(source.round)} / ${phaseLabel(source.phase)}`
}

/** Collapses whitespace and cuts long text for one-line summaries. */
export function shorten(text: string, maxLength = 90): string {
  const singleLine = text.replace(/\s+/g, ' ').trim()
  return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength)}…` : singleLine
}

export function joinParts(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' · ')
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = Math.round(totalSeconds % 60)
  return minutes ? t('{minutes} 分 {seconds} 秒', { minutes, seconds }) : t('{seconds} 秒', { seconds })
}

/** Board timestamps are UTC without a zone. Today shows only the clock. */
export function formatEventTime(timestamp: string): string {
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(timestamp)
  const date = new Date(hasZone ? timestamp : `${timestamp.replace(' ', 'T')}Z`)
  if (Number.isNaN(date.getTime())) return timestamp
  const clock = date.toLocaleTimeString(getActiveLocale() === 'zh' ? 'zh-CN' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  if (date.toDateString() === new Date().toDateString()) return clock
  const month = getActiveLocale() === 'zh' ? date.getMonth() + 1 : date.toLocaleString('en', { month: 'short' })
  return t('{month}月{day}日 {clock}', { month, day: date.getDate(), clock })
}
