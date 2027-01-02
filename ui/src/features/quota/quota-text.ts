/** What the card, the labels and the settings say about exhausted quotas. Pure functions only. */
import { t } from '../../i18n'
import type { AccountCooldown, QuotaWait } from '../../protocol/types'
import { engineText } from '../../state/errors'
import { formatTime, joinParts } from '../labels'

const time = (ms: number) => formatTime(new Date(ms))

export function waitTitle({ who, billing, state }: QuotaWait): string {
  if (state === 'resuming') return t('正在继续')
  return billing ? t('{who} 余额不足', { who }) : t('{who} 额度已用完', { who })
}

/** When the work goes on, or why it does not. `auto` is the setting for all rooms. */
export function waitLine(wait: QuotaWait, auto: boolean | null, now = Date.now()): string {
  const { state, resetAtMs, resumeAtMs, reason } = wait
  if (state === 'resuming') return t('从保留的进度接着做。')
  if (state === 'needs_user') return reason ? engineText(reason) : t('需要你决定如何继续。')
  if (resumeAtMs !== null) {
    const values = { time: time(resumeAtMs) }
    return resetAtMs === null ? t('没有给出重置时间，约 {time} 再试一次。', values) : t('约 {time} 自动继续。', values)
  }
  const off = auto === false ? t('自动继续已关闭。') : ''
  if (resetAtMs === null) return off + t('没有给出重置时间，需要你点击继续。')
  if (resetAtMs <= now) return off + t('额度应已恢复，点击继续即可。')
  return off + t('约 {time} 恢复，届时需要你点击继续。', { time: time(resetAtMs) })
}

function keptLabel(name: string, task: string | null): string {
  switch (name) {
    case 'draft':
      return t('已写好的草案')
    case 'task_frozen':
      return t('子任务 {task} 的实现，检查和测试已通过，待复核', { task })
    case 'task_partial':
      return t('子任务 {task} 的部分修改', { task })
    case 'answers':
      return t('本阶段已交的稿件')
    case 'proposals':
      return t('已提交的提案')
    case 'critiques':
      return t('互评意见')
    case 'contract':
      return t('共同约定')
    case 'work_items':
      return t('已有的任务成果')
    default:
      return ''
  }
}

/** Empty when nothing was finished yet. Names of a newer engine are left out. */
export function keptText({ kept, taskId }: QuotaWait): string {
  const labels = kept.map((name) => keptLabel(name, taskId)).filter(Boolean)
  return labels.length ? t('已保留：{items}', { items: labels.join(t('、')) }) : ''
}

/** Asked before another member takes over. Only the implementation of a task has to start again. */
export function replaceText({ kind, stage, who, taskId }: QuotaWait, member: string): string {
  const question = t('由 {member} 接手 {who} 未完成的步骤并立即继续？', { member, who })
  if (kind !== 'plan' || stage === 'reviewing') return question
  return `${question}${t('子任务 {task} 会从头实现，已有的修改不保留。', { task: taskId })}`
}

/** Accounts of one provider that rest now. */
export function accountsOf(accounts: AccountCooldown[], provider: string): AccountCooldown[] {
  return accounts.filter(({ key }) => key.split('/')[0].replace(/^gemini$/, 'agy') === provider)
}

/** Some providers keep separate quotas for groups of models. */
function poolLabel(key: string): string {
  const pool = key.slice(key.indexOf('/') + 1)
  if (pool === '*') return ''
  if (pool === 'gemini') return t('Gemini 模型')
  return pool === 'other' ? t('其他模型') : pool
}

export function cooldownText({ key, billing, resetAtMs, sleepUntilMs }: AccountCooldown): string {
  const until = resetAtMs === null ? t('约 {time} 再试', { time: time(sleepUntilMs) }) : t('约 {time} 恢复', { time: time(resetAtMs) })
  return joinParts(poolLabel(key), billing ? t('余额不足') : t('额度冷却中'), !billing && until)
}
