/** The panel beside the result: the original texts behind the stage selected in the graph. */
import type { ReactNode } from 'react'
import { Markdown } from '../../components/Markdown'
import { StepText } from '../../components/StepText'
import { CodeBlock, Disclosure, Hint, IconButton, Row } from '../../components/ui'
import type { ObjectMeta, RunSnapshot } from '../../protocol/types'
import { formatEventTime } from '../labels'
import { splitAttachments } from './attachments'
import { Peer, PhaseBadge, Section, listSource, useRun } from './bits'
import { PROPOSAL_LABELS, RFC_LABELS, RUN_LABELS, WORK_LABELS } from './convergence-labels'
import { RfcEvidence } from './RfcEvidence'
import { type Selection, formatElapsed } from './run-view'
import { StageDialogue } from './StageDialogue'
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

/** Null for an object that the run no longer contains. */
function headingOf(run: RunSnapshot, { kind, name }: Selection): HeadingProps | null {
  const { charter, rfc } = run
  if (kind === 'Charter') return { meta: charter.meta, labels: RUN_LABELS, phase: charter.status.phase, title: charter.spec.title }
  if (kind === 'Rfc') return { meta: rfc.meta, labels: RFC_LABELS, phase: rfc.status.phase, title: t('收敛分歧') }
  // The result has the main column.
  if (kind === 'Delivery') return null
  if (kind === 'Proposal') {
    const proposal = run.proposals.find((candidate) => candidate.meta.name === name)
    const title = proposal?.spec.model || proposal?.spec.peer || name
    return proposal ? { meta: proposal.meta, labels: PROPOSAL_LABELS, phase: proposal.status.phase, title } : null
  }
  const item = run.workItems.find((candidate) => candidate.meta.name === name)
  return item ? { meta: item.meta, labels: WORK_LABELS, phase: item.status.phase, title: item.spec.title } : null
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
  const { text, files } = splitAttachments(spec.goal)
  return (
    <>
      <Section title={t('目标')}>
        <Markdown source={text} />
        {files && (
          <Disclosure summary={t('参考文件')}>
            <CodeBlock>{files}</CodeBlock>
          </Disclosure>
        )}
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
  const { meta, status } = proposal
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
      {status.thesis && (
        <Section title={t('核心主张')}>
          <StepText source={status.thesis} markdown />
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
      <WorkEvidence item={item} />
      <Facts facts={versionFacts(item.meta)} />
    </>
  )
}

export function Evidence({ selection }: { selection: Selection }) {
  const { run, close } = useRun()
  const { kind, name } = selection
  const heading = headingOf(run, selection)
  return (
    <aside id="convergence-evidence" className="card-shell cv-evidence" aria-label={t('中间流程详情')}>
      <div className="card-core">
        <div className="cv-evidence-close">
          <IconButton icon="close" label={t('关闭阶段详情（Esc）')} onPress={close} />
        </div>
        {/* The key resets the scroll position and open details when another step is selected. */}
        <div className="cv-evidence-body" key={`${kind}/${name}`}>
          {heading && <Heading {...heading} />}
          <StageDialogue selection={selection} />
          {kind === 'Charter' && <CharterEvidence />}
          {kind === 'Proposal' && <ProposalEvidence name={name} />}
          {kind === 'Rfc' && (
            <>
              <RfcEvidence />
              <Facts facts={versionFacts(run.rfc.meta)} />
            </>
          )}
          {kind === 'WorkItem' && <WorkItemEvidence name={name} />}
        </div>
      </div>
    </aside>
  )
}
