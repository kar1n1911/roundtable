/** 「收敛 · 统一」: give a goal, follow how several models converge, read the one result. */
import { useState } from 'react'
import { useStudio, useStudioState } from '../app/studio'
import { PageFrame } from '../components/PageFrame'
import { Button, Card, Hint, ResourceStatus, Row } from '../components/ui'
import { RunProvider } from '../features/convergence/bits'
import { Evidence } from '../features/convergence/Evidence'
import { FlowGraph } from '../features/convergence/FlowGraph'
import { ResultColumn } from '../features/convergence/ResultColumn'
import { GoalComposer, RunStatus } from '../features/convergence/RunControls'
import { type Selection, defaultSelection, hasSelection } from '../features/convergence/run-view'
import type { RunSnapshot } from '../protocol/types'
import { t } from '../i18n'

function RunView({ run }: { run: RunSnapshot }) {
  /** Null follows the run: the step in progress is shown until the user picks one. */
  const [chosen, setChosen] = useState<Selection | null>(null)
  const selection = chosen && hasSelection(run, chosen) ? chosen : defaultSelection(run)
  const select = (next: Selection) => {
    setChosen(next)
    const evidence = document.getElementById('convergence-evidence')
    // Only when the click would otherwise change nothing the user can see.
    const isOutOfView = evidence && evidence.getBoundingClientRect().top > window.innerHeight * 0.8
    if (isOutOfView) evidence.scrollIntoView({ block: 'start' })
  }
  return (
    <RunProvider value={{ run, selection, select }}>
      <FlowGraph />
      <div className="cv-reading">
        <ResultColumn />
        <Evidence />
      </div>
    </RunProvider>
  )
}

function EmptyState({ run }: { run: RunSnapshot }) {
  const { navigate } = useStudio()
  const seats = run.nodes.map(({ meta }) => meta.name).join(t('、'))
  return (
    <div className="flex flex-col gap-2 pt-[6vh]">
      <h2 className="text-[28px] leading-tight">{t('把多个模型的意见收敛成一个结果')}</h2>
      <Hint>{t('成员先独立提案，再匿名互评、消解分歧，然后分工执行并互相复核，最后合成一份结果。')}</Hint>
      {seats ? (
        <Hint>{t('将由 {seats} 参与。', { seats })}</Hint>
      ) : (
        <Row>
          <Hint>{t('本房间还没有可用的成员。')}</Hint>
          <Button icon="members" onPress={() => navigate('members')}>
            {t('管理成员')}
          </Button>
        </Row>
      )}
    </div>
  )
}

export function ConvergencePage() {
  const { convergence } = useStudio()
  const { run, failure } = useStudioState((state) => state.convergence)
  if (!run) {
    return (
      <PageFrame>
        <ResourceStatus
          failure={failure}
          loadingText={t('正在读取收敛记录…')}
          retry={() => void convergence.refresh()}
        />
      </PageFrame>
    )
  }
  return (
    <PageFrame wide={run.runId ? 'full' : true}>
      <Card className="flex flex-col gap-3">
        <RunStatus run={run} />
        <GoalComposer />
      </Card>
      {/* The key drops the selection when another run is opened. */}
      {run.runId ? <RunView key={run.runId} run={run} /> : <EmptyState run={run} />}
    </PageFrame>
  )
}
