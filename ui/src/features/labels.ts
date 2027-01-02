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
import type { ReviewVerdict } from '../state/automation'
import { IDEA_ROOM, type RoomStatus } from '../state/room-views'
import { getActiveLocale, localizedLabels, t } from '../i18n'


export function roomTitle(entry: RoomListEntry): string {
  if (entry.project) return entry.project.name
  return entry.room === IDEA_ROOM ? t('新想法') : entry.room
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
  waiting: '等待额度',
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
  waiting_dependency: '等待前置',
  interrupted: '已中断',
})

/** What the engine does by itself at the moment. */
export const AUTOMATION_PHASE_LABELS: Readonly<Record<string, string>> = localizedLabels({
  planning: '正在起草',
  draft_review: '正在独立审稿',
  preflight: '正在核对批准条件',
  baseline: '正在检查改动前的测试',
  implementing: '正在实现',
  repairing: '正在修复',
  reviewing: '正在复核',
})

export const VERDICT_LABELS = localizedLabels<ReviewVerdict>({
  OK: '审稿通过',
  OK_WITH_NOTES: '通过并附建议',
  DISPUTE: '建议修改',
})

/** Kinds of failure, as `rt-plan/src/failure.rs` names them. */
export const FAILURE_LABELS: Readonly<Record<string, string>> = localizedLabels({
  temporary: '临时故障',
  format: '输出格式无效',
  implementation: '没有有效改动',
  check: '检查未通过',
  test: '测试未通过',
  review: '复核未通过',
  defect: '检查脚本有误',
  environment: '环境无法运行',
  quota: '额度不足',
  login: '登录失效',
  safety: '安全检查未通过',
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

/** Board timestamps are UTC without a zone. */
export function formatEventTime(timestamp: string): string {
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(timestamp)
  const date = new Date(hasZone ? timestamp : `${timestamp.replace(' ', 'T')}Z`)
  return Number.isNaN(date.getTime()) ? timestamp : formatTime(date)
}

/** Today shows only the clock. */
export function formatTime(date: Date): string {
  const clock = date.toLocaleTimeString(getActiveLocale() === 'zh' ? 'zh-CN' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  if (date.toDateString() === new Date().toDateString()) return clock
  const month = getActiveLocale() === 'zh' ? date.getMonth() + 1 : date.toLocaleString('en', { month: 'short' })
  return t('{month}月{day}日 {clock}', { month, day: date.getDate(), clock })
}
