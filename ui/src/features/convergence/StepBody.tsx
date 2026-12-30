/** What each step of the graph says about itself. */
import { splitAttachments } from './attachments'
import { Icon } from '../../components/icons'
import { Peer, useRun } from './bits'
import { DELIVERY_LABELS, PROPOSAL_LABELS, RFC_LABELS, WORK_LABELS } from './convergence-labels'
import type { FlowNode } from './flow-layout'
import { formatElapsed, isContested } from './run-view'
import { t } from '../../i18n'

const Time = ({ ms }: { ms: number }) => <span className="cv-step-time">{formatElapsed(ms)}</span>

function WorkItemBody({ name }: { name: string }) {
  const { run } = useRun()
  const item = run.workItems.find((candidate) => candidate.meta.name === name)
  if (!item) return null
  const { spec, status } = item
  const versions = status.attempts.length
  const contested = isContested(item)
  return (
    <>
      <span className="cv-step-text font-medium">{spec.title}</span>
      <span className="mt-auto flex flex-col">
        {status.claimedBy ? (
          <Peer name={status.claimedBy} />
        ) : (
          <span className="text-muted">{WORK_LABELS[status.phase] ?? status.phase}</span>
        )}
        {status.reviewer && (
          <span className="flex min-w-0 items-center gap-1">
            <Icon name="arrowRight" size={11} />
            <Peer name={status.reviewer} />
          </span>
        )}
      </span>
      {versions > 1 && (
        <span
          className="cv-revision"
          data-contested={contested}
          title={contested ? t('复核者仍有异议') : t('退回修改 {count} 次', { count: versions - 1 })}
        >
          <Icon name={contested ? 'close' : 'refresh'} size={11} />
          v1-v{versions}
        </span>
      )}
    </>
  )
}

interface StepFlagsProps {
  isRevised: boolean
  isAsking: boolean
  answers: number
}

/** Marks on the edge of a step: the user changed it, or asked about it. */
export function StepFlags({ isRevised, isAsking, answers }: StepFlagsProps) {
  if (!isRevised && !isAsking && !answers) return null
  return (
    <span className="cv-flags">
      {isRevised && (
        <span className="cv-flag">
          <Icon name="pencil" size={11} />
          {t('已修改')}
        </span>
      )}
      {(isAsking || answers > 0) && (
        <span className={`cv-flag ${isAsking ? 'pulse' : ''}`} title={isAsking ? t('正在解释…') : t('{count} 条解释', { count: answers })}>
          <Icon name="discussion" size={11} />
          {isAsking ? t('解释中') : answers}
        </span>
      )}
    </span>
  )
}

export function StepBody({ node }: { node: FlowNode }) {
  const { run } = useRun()
  const { charter, rfc, delivery } = run
  switch (node.kind) {
    case 'Charter':
      return <span className="cv-step-text cv-step-goal">{splitAttachments(charter.spec.goal).text || charter.spec.title}</span>
    case 'Proposal': {
      const proposal = run.proposals.find((candidate) => candidate.meta.name === node.name)
      if (!proposal) return null
      const { spec, status } = proposal
      return (
        <>
          <Peer name={spec.peer} company={spec.company} />
          <span className="cv-step-text">{status.thesis || (PROPOSAL_LABELS[status.phase] ?? status.phase)}</span>
          <Time ms={status.durationMs} />
        </>
      )
    }
    case 'Rfc': {
      const { phase, critiques, disputesResolved, durationMs } = rfc.status
      return (
        <>
          <strong className="font-semibold">{RFC_LABELS[phase] ?? phase}</strong>
          {critiques.length > 0 && <span>{t('评审 {count} 份', { count: critiques.length })}</span>}
          {disputesResolved.length > 0 && (
            <span className="text-good">{t('消解分歧 {count} 处', { count: disputesResolved.length })}</span>
          )}
          <Time ms={durationMs} />
        </>
      )
    }
    case 'WorkItem':
      return <WorkItemBody name={node.name} />
    case 'Delivery': {
      const { phase, unifiedBy, lineage, durationMs } = delivery.status
      const label = charter.status.phase === 'Failed' ? t('没有产出') : (DELIVERY_LABELS[phase] ?? phase)
      return (
        <>
          <strong className="font-semibold">{label}</strong>
          {lineage.length > 0 && <span>{t('共 {count} 节', { count: lineage.length })}</span>}
          {unifiedBy && <Peer name={unifiedBy} />}
          <Time ms={durationMs} />
        </>
      )
    }
  }
}
