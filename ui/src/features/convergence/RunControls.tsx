/** Which run is open, how it is going, and who takes part. */
import { useEffect, useState } from 'react'
import { useStudio, useStudioState } from '../../app/studio'
import { Badge, Button, Row } from '../../components/ui'
import type { PeerNode, RunSnapshot, RunSummary } from '../../protocol/types'
import { engineText } from '../../state/errors'
import { formatEventTime, joinParts, shorten } from '../labels'
import { CompanyMark, PhaseBadge } from './bits'
import { NODE_LABELS, RUN_LABELS } from './convergence-labels'
import { formatElapsed } from './run-view'
import { revisedTitle } from './stage-target'
import { t } from '../../i18n'

/** Counts up only while the run is in progress. */
function RunTime({ run }: { run: RunSnapshot }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!run.running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [run.running])
  const { startedAt, finishedAt } = run.charter.status
  const end = finishedAt ? Date.parse(finishedAt) : now
  const elapsed = end - Date.parse(startedAt)
  if (!(elapsed > 0) || (!finishedAt && !run.running)) return null
  return <span className="font-mono text-xs text-muted tabular-nums">{formatElapsed(elapsed)}</span>
}

function NodeChip({ node }: { node: PeerNode }) {
  const { state, activeLease, lastError } = node.status
  const detail = state === 'Busy' && activeLease ? activeLease : (NODE_LABELS[state] ?? state)
  const title = joinParts(node.spec.model, lastError && engineText(lastError))
  return (
    <li className="flex min-w-0 items-center gap-1.5" title={title}>
      <CompanyMark company={node.spec.company} />
      <span className="truncate font-medium">{node.meta.name}</span>
      <span className="cv-node-state" data-state={state}>
        {detail}
      </span>
    </li>
  )
}

/** A run that waits for quota keeps its phase, which alone would look like work in progress. */
const runLabel = ({ phase, waiting }: RunSummary): string =>
  joinParts(waiting && t('等待额度'), RUN_LABELS[phase] ?? phase)

/** With a `placeholder`, no run is open and every one is offered. */
export function RunSelect({ placeholder }: { placeholder?: string }) {
  const { convergence, run } = useStudio()
  const { run: open, runs, pickedId } = useStudioState((state) => state.convergence)
  if (runs.length < (placeholder ? 1 : 2)) return null
  return (
    <select
      id="convergence-run"
      className="input w-auto max-w-[280px] min-w-0 truncate"
      aria-label={placeholder ?? t('运行记录')}
      value={placeholder ? '' : (pickedId ?? open?.runId)}
      onChange={(event) => {
        const { value } = event.target
        void run(() => convergence.open(value))
      }}
    >
      {placeholder && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {runs.map((item) => (
        <option key={item.runId} value={item.runId}>
          {joinParts(
            formatEventTime(item.startedAt),
            shorten(item.title, 40),
            runLabel(item),
          )}
        </option>
      ))}
    </select>
  )
}

/** What was changed, with the way back to the run before it. */
function RevisionOrigin({ run }: { run: RunSnapshot }) {
  const { convergence } = useStudio()
  const runs = useStudioState((state) => state.convergence.runs)
  const title = revisedTitle(run)
  const parent = runs.find(({ runId }) => runId === run.parentRunId)
  if (!title) return null
  return (
    <span className="flex min-w-0 items-center gap-1">
      <Badge tone="info">{t('修改自 {stage}', { stage: shorten(title, 32) })}</Badge>
      {parent && (
        <Button variant="ghost" icon="history" onPress={() => convergence.open(parent.runId)}>
          {t('查看修改前')}
        </Button>
      )}
    </span>
  )
}

/** One quiet line. A single run that went well needs none. */
export function RunStatus({ run }: { run: RunSnapshot }) {
  const hasChoice = useStudioState((state) => state.convergence.runs.length > 1)
  const isDone = run.charter.status.phase === 'Completed'
  const isOpen = run.running || run.waiting !== undefined
  const nodes = isOpen ? run.nodes : run.nodes.filter(({ status }) => ['Degraded', 'CoolingDown'].includes(status.state))
  if (!hasChoice && isDone && !run.revisedTarget && !nodes.length) return null
  return (
    <Row className="gap-x-4 text-[12.5px]">
      <RunSelect />
      {!isDone && (
        <span className="flex items-center gap-2" role="status">
          {run.waiting && <Badge>{t('等待额度')}</Badge>}
          <PhaseBadge labels={RUN_LABELS} phase={run.charter.status.phase} />
          <RunTime run={run} />
        </span>
      )}
      <RevisionOrigin run={run} />
      {nodes.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1" aria-label={t('参与成员')}>
          {nodes.map((node) => (
            <NodeChip key={node.meta.name} node={node} />
          ))}
        </ul>
      )}
    </Row>
  )
}
