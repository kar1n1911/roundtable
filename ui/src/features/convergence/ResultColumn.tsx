/** The page to read: the result first, and folded below and above it why it can be trusted. */
import { useState } from 'react'
import { useSnapshot, useStudio } from '../../app/studio'
import { LongMarkdown, Markdown, type SectionTarget } from '../../components/Markdown'
import { occurrenceOf } from '../../components/markdown-index'
import { Badge, Button, Card, Disclosure, Hint, Row, Warning } from '../../components/ui'
import { engineText } from '../../state/errors'
import { RunWaitCard } from '../quota/RunWaitCard'
import { ItemLink, Peer, useRun } from './bits'
import { replacingPlan } from '../quota/replacing'
import { draftPlanFrom, planObstacle } from './plan-handoff'
import { EventTimeline } from './EventTimeline'
import { ResolutionTable } from './ResolutionTable'
import { StageDialogue } from './StageDialogue'
import { UnpassedRecovery } from './UnpassedRecovery'
import { countEvidence, failureOf } from './run-view'
import { t } from '../../i18n'

function Metrics() {
  const { run } = useRun()
  const count = countEvidence(run)
  const isPartial = count.integrated < count.items
  const metrics: [label: string, value: string | number][] = [
    [t('提案'), count.proposals],
    [t('互评'), count.critiques],
    [t('消解分歧'), count.resolved],
    [t('集成任务'), isPartial ? `${count.integrated}/${count.items}` : count.integrated],
    [t('同伴复核'), count.reviews],
    [t('其中跨公司'), count.crossCompany],
    [t('退回修改'), count.sentBack],
  ]
  if (count.contested) metrics.push([t('仍有异议'), count.contested])
  return (
    <dl className="cv-metrics">
      {metrics.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Summary() {
  const { run } = useRun()
  const { charter, delivery } = run
  const isFailed = charter.status.phase === 'Failed'
  const absent = delivery.status.absentSeats ?? []
  return (
    <header className="flex flex-col gap-2">
      <h2 className="text-[22px] leading-snug break-words">{charter.spec.title}</h2>
      {absent.length > 0 && (
        <Hint>{t('{names} 因额度不足缺席，结果中没有它们后续的独立意见。', { names: absent.join(t('、')) })}</Hint>
      )}
      {delivery.status.executiveSummary && <Markdown source={delivery.status.executiveSummary} />}
      {!delivery.status.executiveSummary && !isFailed && (
        <Hint>{t('所有任务完成复核后，统一结果会出现在这里。')}</Hint>
      )}
      {isFailed && <Hint>{t('这次运行没有产出统一结果。流程图和协调事件里可以看到停在哪一步。')}</Hint>}
      {isFailed && <Warning>{engineText(failureOf(run))}</Warning>}
    </header>
  )
}

/** Why the result can be trusted, in one line. Open objections must not hide behind it. */
function ConvergenceDigest() {
  const { run } = useRun()
  const { resolved, verified, contested } = countEvidence(run)
  if (!resolved && !verified && !contested && run.rfc.status.phase !== 'Ratified') return null
  return (
    <Disclosure
      className="cv-fold"
      summary={
        <>
          {t('已消解 {resolved} 处分歧 · {verified} 项分工核验', { resolved, verified })}{' '}
          {contested > 0 && <Badge tone="danger">{t('仍有异议 {count} 项', { count: contested })}</Badge>}
        </>
      }
    >
      <Metrics />
      <ResolutionTable />
    </Disclosure>
  )
}

function UnifiedResult({ target }: { target: SectionTarget | null }) {
  const studio = useStudio()
  const snapshot = useSnapshot()
  const { run } = useRun()
  const { unifiedMarkdown, unifiedBy } = run.delivery.status
  if (!unifiedMarkdown) return null
  const obstacle = planObstacle(snapshot)
  const repo = snapshot.project?.path
  const copy = async () => {
    await navigator.clipboard.writeText(unifiedMarkdown)
    studio.notify(t('统一结果已复制'))
  }
  return (
    <Card className="flex flex-col gap-4">
      <Row className="border-b border-line pb-3">
        <h2 className="text-[17px]">{t('统一结果')}</h2>
        {unifiedBy && <Hint>{t('由 {who} 统一', { who: unifiedBy })}</Hint>}
        <span className="flex-1" />
        <Button icon="copy" onPress={copy}>
          {t('复制 Markdown')}
        </Button>
        {repo && (
          <Button
            variant="primary"
            icon="plan"
            disabled={obstacle !== null}
            title={obstacle ?? t('用统一结果起草代码计划，批准后才会执行')}
            onPress={() => replacingPlan(studio, () => draftPlanFrom(studio, run, repo))}
          >
            {t('转为代码实施计划')}
          </Button>
        )}
      </Row>
      <div className="cv-document">
        <LongMarkdown
          source={unifiedMarkdown}
          target={target}
          onMissing={() => studio.notify(t('正文中没有找到这一节'))}
        />
      </div>
    </Card>
  )
}

function Lineage({ onShow }: { onShow(heading: string, occurrence: number): void }) {
  const { lineage } = useRun().run.delivery.status
  if (!lineage.length) return null
  const headings = lineage.map(({ heading }) => heading)
  return (
    <Disclosure className="cv-fold" summary={t('章节溯源 · {count} 节', { count: lineage.length })}>
      <ol className="cv-lineage">
        {lineage.map((section, index) => (
          <li key={index}>
            <button
              type="button"
              className="text-left font-medium hover:text-accent"
              onClick={() => onShow(section.heading, occurrenceOf(headings, index))}
            >
              {section.heading.replace(/^#+\s*/, '')}
            </button>
            <dl>
              <dt>{t('来源任务')}</dt>
              <dd>
                {section.sourceWorkItems.map((name) => (
                  <ItemLink key={name} name={name} />
                ))}
              </dd>
              {section.verifiedBy.length > 0 && <dt>{t('复核通过')}</dt>}
              {section.verifiedBy.length > 0 && (
                <dd>
                  {section.verifiedBy.map((name) => (
                    <Peer key={name} name={name} />
                  ))}
                </dd>
              )}
              {section.resolvedDisputes.length > 0 && <dt>{t('涉及分歧')}</dt>}
              {section.resolvedDisputes.length > 0 && <dd>{section.resolvedDisputes.join(t('、'))}</dd>}
            </dl>
          </li>
        ))}
      </ol>
    </Disclosure>
  )
}

export function ResultColumn() {
  const { run } = useRun()
  const [target, setTarget] = useState<(SectionTarget & { runId: string }) | null>(null)
  const show = (heading: string, occurrence: number) =>
    setTarget((last) => ({ heading, occurrence, runId: run.runId, seq: (last?.seq ?? 0) + 1 }))
  return (
    <article id="convergence-result" className="cv-result">
      <RunWaitCard run={run} />
      <Summary />
      <UnpassedRecovery />
      <ConvergenceDigest />
      <StageDialogue selection={{ kind: 'Delivery', name: run.delivery.meta.name }} />
      <UnifiedResult key={run.runId} target={target?.runId === run.runId ? target : null} />
      <div>
        <Lineage onShow={show} />
        <EventTimeline />
      </div>
    </article>
  )
}
