/** Names and colours of the phases a run goes through. */
import { localizedLabels } from '../../i18n'

type Labels = Readonly<Record<string, string>>

export const RUN_LABELS: Labels = localizedLabels({
  Idle: '未开始',
  Proposing: '独立提案',
  ConvergingRfc: '收敛分歧',
  ExecutingWork: '执行任务',
  Unifying: '统一结果',
  Completed: '已完成',
  Failed: '未完成',
})
export const NODE_LABELS: Labels = localizedLabels({ Ready: '就绪', Busy: '工作中', CoolingDown: '冷却中', Degraded: '不可用' })
export const PROPOSAL_LABELS: Labels = localizedLabels({
  Pending: '等待',
  Running: '作答中',
  Submitted: '已提交',
  Failed: '失败',
})
export const RFC_LABELS: Labels = localizedLabels({
  WaitingProposals: '等待提案',
  Critiquing: '互相评审',
  Synthesizing: '合成约定',
  Ratified: '已达成约定',
})
export const WORK_LABELS: Labels = localizedLabels({
  Open: '待领取',
  Claimed: '已领取',
  InProgress: '撰写中',
  Consulting: '咨询同伴',
  PeerReview: '同伴复核',
  RevisionNeeded: '退回修改',
  Integrated: '已集成',
})
export const DELIVERY_LABELS: Labels = localizedLabels({
  Pending: '等待任务',
  Unifying: '统一中',
  Completed: '已完成',
})

/** Revisions that concern more than one stage, by the engine's `revisedTarget`. */
export const REVISED_LABELS: Labels = localizedLabels({
  'unpassed:work_items': '未通过项',
  'charter:goal': '整套方案',
})

/** Badge tones. Declared here because the root type check covers `.ts` files without JSX. */
type PhaseTone = 'neutral' | 'good' | 'warn' | 'danger' | 'info'

const TONES: Record<string, PhaseTone> = {
  Completed: 'good',
  Ratified: 'good',
  Submitted: 'good',
  Integrated: 'good',
  Ready: 'good',
  Failed: 'danger',
  Degraded: 'danger',
  RevisionNeeded: 'warn',
  Idle: 'neutral',
  CoolingDown: 'neutral',
  Pending: 'neutral',
  Open: 'neutral',
  WaitingProposals: 'neutral',
}

export const phaseTone = (phase: string): PhaseTone => TONES[phase] ?? 'info'
