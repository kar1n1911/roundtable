/** The right column shows the original texts behind the step selected in the graph. */
import type { ReactNode } from 'react'
import { Markdown } from '../../components/Markdown'
import { Hint, Row } from '../../components/ui'
import type { ObjectMeta } from '../../protocol/types'
import { formatEventTime } from '../labels'
import { Peer, PhaseBadge, Section, listSource, useRun } from './bits'
import { DELIVERY_LABELS, PROPOSAL_LABELS, RFC_LABELS, RUN_LABELS, WORK_LABELS } from './convergence-labels'
import { EventTimeline } from './EventTimeline'
import { RfcEvidence } from './RfcEvidence'
import { formatElapsed } from './run-view'
import { WorkEvidence } from './WorkEvidence'
import { t } from '../../i18n'

interface HeadingProps {
  meta: ObjectMeta
  labels: Readonly<Record<string, string>>
  phase: string
  title: string
}

function Heading({ meta, labels, phase, title }: HeadingProps) {
  return (
    <header className="flex flex-col gap-1">
      <Row>
        <span className="font-mono text-[11.5px] text-muted">
          {meta.kind}/{meta.name}
        </span>
        <PhaseBadge labels={labels} phase={phase} />
      </Row>
      <h2 className="text-[17px] leading-snug break-words">{title}</h2>
    </header>
  )
}

function Facts({ facts }: { facts: [name: string, value: ReactNode][] }) {
  return (
    <dl className="cv-facts">
      {facts
        .filter(([, value]) => value !== '')
        .map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  )
}

/** Field names of the resource model, the same in every language. */
const versionFacts = (meta: ObjectMeta): [string, ReactNode][] => [
  ['generation', meta.generation],
  ['resourceVersion', meta.resourceVersion],
]

function CharterEvidence() {
  const { meta, spec, status } = useRun().run.charter
  const { startedAt, finishedAt } = status
  return (
    <>
      <Heading meta={meta} labels={RUN_LABELS} phase={status.phase} title={spec.title} />
      <Section title={t('目标')}>
        <Markdown source={spec.goal} />
      </Section>
      <Facts
        facts={[
          [t('项目目录'), spec.cwd],
          [t('开始'), startedAt && formatEventTime(startedAt)],
          [t('结束'), finishedAt ? formatEventTime(finishedAt) : ''],
        ]}
      />
      <Facts facts={[...versionFacts(meta), ['observedGeneration', status.observedGeneration]]} />
    </>
  )
}

function ProposalEvidence({ name }: { name: string }) {
  const { run, select } = useRun()
  const proposal = run.proposals.find((candidate) => candidate.meta.name === name)
  if (!proposal) return null
  const { meta, spec, status } = proposal
  return (
    <>
      {run.proposals.length > 1 && (
        <div className="segmented" role="group" aria-label={t('对比提案')}>
          {run.proposals.map((item) => (
            <button
              key={item.meta.name}
              type="button"
              className="segment cv-segment"
              aria-pressed={item.meta.name === name}
              onClick={() => select({ kind: 'Proposal', name: item.meta.name })}
            >
              <Peer name={item.spec.peer} company={item.spec.company} />
            </button>
          ))}
        </div>
      )}
      <Heading meta={meta} labels={PROPOSAL_LABELS} phase={status.phase} title={spec.model || spec.peer} />
      {status.thesis && (
        <Section title={t('核心主张')}>
          <Markdown source={status.thesis} />
        </Section>
      )}
      {status.proposedTasks.length > 0 && (
        <Section title={t('建议的任务')}>
          <Markdown source={listSource(status.proposedTasks, true)} />
        </Section>
      )}
      <Section title={t('原文')} aside={formatElapsed(status.durationMs)}>
        {status.rawMarkdown ? <Markdown source={status.rawMarkdown} /> : <Hint>{t('这一步还没有内容。')}</Hint>}
      </Section>
      <Facts facts={versionFacts(meta)} />
    </>
  )
}

function WorkItemEvidence({ name }: { name: string }) {
  const item = useRun().run.workItems.find((candidate) => candidate.meta.name === name)
  if (!item) return null
  return (
    <>
      <Heading meta={item.meta} labels={WORK_LABELS} phase={item.status.phase} title={item.spec.title} />
      <WorkEvidence item={item} />
      <Facts facts={versionFacts(item.meta)} />
    </>
  )
}

function DeliveryEvidence() {
  const { meta, spec, status } = useRun().run.delivery
  return (
    <>
      <Heading meta={meta} labels={DELIVERY_LABELS} phase={status.phase} title={t('统一结果')} />
      {status.executiveSummary ? (
        <Markdown source={status.executiveSummary} />
      ) : (
        <Hint>{t('这一步还没有内容。')}</Hint>
      )}
      <Facts
        facts={[
          [t('统一者'), status.unifiedBy],
          [t('格式'), spec.unifyFormat],
          [t('用时'), formatElapsed(status.durationMs)],
        ]}
      />
      <Facts facts={versionFacts(meta)} />
    </>
  )
}

export function Evidence() {
  const { run, selection } = useRun()
  const { kind, name } = selection
  return (
    <aside id="convergence-evidence" className="card-shell cv-evidence" aria-label={t('中间流程详情')}>
      <div className="card-core">
        {/* The key resets the scroll position and open details when another step is selected. */}
        <div className="cv-evidence-body" key={`${kind}/${name}`}>
          {kind === 'Charter' && <CharterEvidence />}
          {kind === 'Proposal' && <ProposalEvidence name={name} />}
          {kind === 'Rfc' && (
            <>
              <Heading meta={run.rfc.meta} labels={RFC_LABELS} phase={run.rfc.status.phase} title={t('收敛分歧')} />
              <RfcEvidence />
              <Facts facts={versionFacts(run.rfc.meta)} />
            </>
          )}
          {kind === 'WorkItem' && <WorkItemEvidence name={name} />}
          {kind === 'Delivery' && <DeliveryEvidence />}
        </div>
        <EventTimeline />
      </div>
    </aside>
  )
}
