/** Pure helpers for asking about one stage of a run, or changing it. */
import type { RunSnapshot, StageExplanation, StageTargetKind } from '../../protocol/types'
import type { PendingQuestion } from '../../state/store'
import { REVISED_LABELS } from './convergence-labels'
import type { Selection, SelectionKind } from './run-view'
import { t } from '../../i18n'

const TARGET_KINDS: Record<SelectionKind, StageTargetKind> = {
  Charter: 'charter',
  Proposal: 'proposal',
  Rfc: 'rfc',
  WorkItem: 'work_item',
  Delivery: 'delivery',
}

export const targetKind = ({ kind }: Selection): StageTargetKind => TARGET_KINDS[kind]

/** Reads the engine's `work_item:wi-2`. Null when a newer engine names something unknown. */
export function parseTarget(text: string | null | undefined): Selection | null {
  const [target, ...name] = (text ?? '').split(':')
  const kind = (Object.keys(TARGET_KINDS) as SelectionKind[]).find((key) => TARGET_KINDS[key] === target)
  return kind && name.length ? { kind, name: name.join(':') } : null
}

/** How much of a finished run is done again. */
export type RecoveryScope = 'unpassed' | 'charter'

export const recoveryTarget = (run: RunSnapshot, scope: RecoveryScope) =>
  scope === 'unpassed'
    ? ({ targetKind: 'unpassed', targetId: 'work_items' } as const)
    : ({ targetKind: 'charter', targetId: run.charter.meta.name } as const)

/** What a run has changed in the one before it. Empty when nothing known. */
export function revisedTitle(run: RunSnapshot): string {
  const known = run.revisedTarget && REVISED_LABELS[run.revisedTarget]
  if (known) return known
  const target = parseTarget(run.revisedTarget)
  return target ? stageTitle(run, target) : ''
}

/** Short name of a stage, for the composer and the header of a revision. */
export function stageTitle(run: RunSnapshot, { kind, name }: Selection): string {
  if (kind === 'Charter') return t('目标')
  if (kind === 'Rfc') return t('收敛分歧')
  if (kind === 'Delivery') return t('统一结果')
  if (kind === 'WorkItem') {
    const title = run.workItems.find(({ meta }) => meta.name === name)?.spec.title
    return title ? `${name} · ${title}` : name
  }
  const peer = run.proposals.find(({ meta }) => meta.name === name)?.spec.peer
  return t('{who} 的提案', { who: peer ?? name })
}

/** Items that build on `name`, directly or through others. */
export function dependentsOf(run: RunSnapshot, name: string): string[] {
  const affected = new Set([name])
  let before = 0
  while (before !== affected.size) {
    before = affected.size
    for (const { meta, spec } of run.workItems) if (spec.deps.some((dep) => affected.has(dep))) affected.add(meta.name)
  }
  affected.delete(name)
  return run.workItems.map(({ meta }) => meta.name).filter((item) => affected.has(item))
}

/** What a change recomputes and what it keeps. The engine's `revision.rs` decides, this explains. */
export function impactOf(run: RunSnapshot, { kind, name }: Selection): string {
  switch (kind) {
    case 'Charter':
      return t('目标改变后，提案、约定、任务和统一结果全部重算')
    case 'Proposal':
      return t('只重写这份提案，保留其他提案，再重算约定、任务和统一结果')
    case 'Rfc':
      return t('保留全部独立提案，重算约定、任务和统一结果')
    case 'Delivery':
      return t('保留全部任务成果，只重新整合统一结果')
    case 'WorkItem': {
      const dependents = dependentsOf(run, name)
      const kept = run.workItems.length - dependents.length - 1
      const items = [name, ...dependents].join(t('、'))
      return kept
        ? t('只重算 {items} 和统一结果，保留提案、约定和其余 {count} 项任务', { items, count: kept })
        : t('只重算 {items} 和统一结果，保留提案和约定', { items })
    }
  }
}

export function explanationsOf(run: RunSnapshot, selection: Selection): StageExplanation[] {
  const kind = targetKind(selection)
  return (run.explanations ?? []).filter((entry) => entry.targetKind === kind && entry.targetId === selection.name)
}

/** The question about this stage that still waits for its answer. */
export function pendingFor(
  asking: PendingQuestion | null,
  run: RunSnapshot,
  selection: Selection,
): PendingQuestion | null {
  const isHere =
    asking?.runId === run.runId && asking.kind === targetKind(selection) && asking.name === selection.name
  return isHere ? asking : null
}

export const hasArrived = (asking: PendingQuestion, run: RunSnapshot): boolean =>
  run.runId === asking.runId && (run.explanations?.length ?? 0) > asking.answered
