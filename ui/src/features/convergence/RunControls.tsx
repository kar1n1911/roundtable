/** Which run is open, how it is going, who takes part, and the goal of the next one. */
import { useEffect, useState } from 'react'
import { useRoomForm, useStudio, useStudioState } from '../../app/studio'
import { TextArea } from '../../components/fields'
import { Button, Hint, Row } from '../../components/ui'
import type { PeerNode, RunSnapshot } from '../../protocol/types'
import { engineText } from '../../state/errors'
import { formatEventTime, joinParts, shorten } from '../labels'
import { CompanyMark, PhaseBadge } from './bits'
import { NODE_LABELS, RUN_LABELS } from './convergence-labels'
import { formatElapsed, isRunActive } from './run-view'
import { t } from '../../i18n'

const GOAL_ID = 'convergence-goal'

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

function RunSelect() {
  const { convergence, run } = useStudio()
  const { run: open, runs, pickedId } = useStudioState((state) => state.convergence)
  if (!runs.length) return null
  return (
    <select
      id="convergence-run"
      className="input w-auto max-w-[280px] min-w-0 truncate"
      aria-label={t('运行记录')}
      value={pickedId ?? open?.runId}
      onChange={(event) => {
        const { value } = event.target
        void run(() => convergence.open(value))
      }}
    >
      {runs.map((item) => (
        <option key={item.runId} value={item.runId}>
          {joinParts(
            formatEventTime(item.startedAt),
            shorten(item.title, 40),
            RUN_LABELS[item.phase] ?? item.phase,
          )}
        </option>
      ))}
    </select>
  )
}

export function RunStatus({ run }: { run: RunSnapshot }) {
  const { openSettings } = useStudio()
  return (
    <Row className="gap-x-4">
      <RunSelect />
      {run.runId && (
        <span className="flex items-center gap-2" role="status">
          <PhaseBadge labels={RUN_LABELS} phase={run.charter.status.phase} />
          <RunTime run={run} />
        </span>
      )}
      <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-[12.5px]" aria-label={t('参与成员')}>
        {run.nodes.map((node) => (
          <NodeChip key={node.meta.name} node={node} />
        ))}
      </ul>
      <Button
        variant="ghost"
        icon="gear"
        title={t('查看哪些 CLI 已连接，以及如何接入其他模型')}
        onPress={() => openSettings('providers')}
      >
        {t('接入设置')}
      </Button>
    </Row>
  )
}

export function GoalComposer() {
  const { convergence, store } = useStudio()
  const room = useStudioState((state) => state.room)
  const online = useStudioState((state) => state.snapshot?.online === true)
  const isActive = useStudioState((state) => isRunActive(state.convergence))
  const [goal, setGoal] = useRoomForm('convergence', '')
  const start = async () => {
    const text = goal.trim()
    if (!text) throw new Error(t('请先写下目标'))
    await convergence.start(text)
    store.clearSentText(room, 'convergence', text)
  }
  if (isActive) {
    return (
      <Row className="justify-between">
        <Hint>{t('运行进行中，可以切换页面或项目，不会中止。')}</Hint>
        <Button variant="danger" icon="stop" disabled={!online} onPress={() => convergence.cancel()}>
          {t('停止运行')}
        </Button>
      </Row>
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start gap-2">
        <TextArea
          id={GOAL_ID}
          label={t('目标')}
          className="cv-goal flex-1"
          rows={1}
          maxLength={4000}
          value={goal}
          placeholder={t('写下目标，成员会独立作答，再收敛成一个结果')}
          onChange={setGoal}
          onSubmit={start}
        />
        <Button variant="primary" trailingIcon="arrowRight" disabled={!online} onPress={start}>
          {t('开始收敛')}
        </Button>
      </div>
      <Hint>{t('使用当前项目和本房间的成员，会消耗对应账号的额度。')}</Hint>
    </div>
  )
}
