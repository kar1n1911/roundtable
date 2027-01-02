/**
 * Who did how much of a plan. The engine counts, and these functions only read and word it.
 * `hosts/macos/…/Models/PlanWorkload.swift` follows the same rules with the same test data.
 */
import { t } from '../i18n'
import { asNumber, asRecords, asText } from './json-readers'

/** One member's part of a plan: planned for a draft, recorded once the plan runs. */
export interface WorkloadShare {
  who: string
  drafted: number
  implemented: number
  reviewed: number
  /** Percentage of the estimated work. Unrelated to the quota of the account. */
  share: number
}

/** The model calls one member made for one draft of a task. */
export interface AttemptWork {
  who: string
  kind: string
  /** Empty until a review ends with a valid verdict. */
  verdict: string
}

/** The member with the largest share comes first. */
export function readWorkload(value: unknown): WorkloadShare[] {
  return asRecords(value)
    .map((record) => ({
      who: asText(record.who),
      drafted: asNumber(record.drafted) ?? 0,
      implemented: asNumber(record.implemented) ?? 0,
      reviewed: asNumber(record.reviewed) ?? 0,
      share: asNumber(record.share) ?? 0,
    }))
    .filter(({ who }) => who)
    .sort((a, b) => b.share - a.share)
}

/** Plans from before the field have no entries. */
export function readAttemptWork(value: unknown): AttemptWork[] {
  return asRecords(value)
    .map((record) => ({ who: asText(record.who), kind: asText(record.kind), verdict: asText(record.verdict) }))
    .filter(({ who }) => who)
}

function memberText({ who, drafted, implemented, reviewed }: WorkloadShare): string {
  const parts = [
    drafted > 0 && t('起草 {count}', { count: drafted }),
    implemented > 0 && t('实现 {count}', { count: implemented }),
    reviewed > 0 && t('复核 {count}', { count: reviewed }),
  ].filter(Boolean)
  return parts.length ? `${who} ${parts.join(t('、'))}` : ''
}

export interface WorkloadText {
  label: string
  text: string
  hint: string
}

/** Null unless at least two members take part, because one alone has nothing to compare. */
export function workloadText(status: string, workload: WorkloadShare[]): WorkloadText | null {
  const members = workload.map(memberText).filter(Boolean)
  if (members.length < 2) return null
  const shares = workload.map(({ who, share }) => `${who} ${Math.round(share)}%`)
  return {
    label: status === 'draft' ? t('预计分工') : t('分工'),
    text: members.join(' · '),
    hint: `${t('按任务大小和调用次数估算的工作量占比，不是账号额度')}\n${shares.join(' · ')}`,
  }
}

/**
 * Who really worked on a draft. An assigned reviewer only counts after giving a verdict. Every call
 * has its own entry, so a member that was asked again is named once.
 */
export function attemptWorkText(work: AttemptWork[]): string {
  const parts = work.flatMap(({ who, kind, verdict }) => {
    if (kind === 'implement') return [t('{who} 实现', { who })]
    if (kind === 'review' && verdict) return [t('{who} 复核', { who })]
    const finished = work.some((other) => other.who === who && other.kind === 'review' && other.verdict)
    if (kind === 'review' && !finished) return [t('{who} 复核未完成', { who })]
    return []
  })
  if (parts.length && !work.some(({ kind }) => kind === 'review')) parts.push(t('未到复核'))
  return [...new Set(parts)].join(' · ')
}
