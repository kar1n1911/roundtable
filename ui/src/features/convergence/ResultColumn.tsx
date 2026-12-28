/** The left column answers two questions: what is the result, and why can it be trusted. */
import { type RefObject, useRef } from 'react'
import { useSnapshot, useStudio } from '../../app/studio'
import { Markdown } from '../../components/Markdown'
import { Button, Card, Hint, Row, Warning } from '../../components/ui'
import { engineText } from '../../state/errors'
import { ItemLink, Peer, useRun } from './bits'
import { draftPlanFrom, planObstacle } from './plan-handoff'
import { ResolutionTable } from './ResolutionTable'
import { countEvidence, failureOf, headingKey } from './run-view'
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
  return (
    <header className="flex flex-col gap-2">
      <h2 className="text-[22px] leading-snug break-words">{charter.spec.title}</h2>
      {delivery.status.executiveSummary && <Markdown source={delivery.status.executiveSummary} />}
      {!delivery.status.executiveSummary && !isFailed && (
        <Hint>{t('所有任务完成复核后，统一结果会出现在这里。')}</Hint>
      )}
      {isFailed && <Hint>{t('这次运行没有产出统一结果。流程图和协调事件里可以看到停在哪一步。')}</Hint>}
      {isFailed && <Warning>{engineText(failureOf(run))}</Warning>}
      <Metrics />
    </header>
  )
}

function UnifiedResult({ body }: { body: RefObject<HTMLDivElement | null> }) {
  const studio = useStudio()
  const snapshot = useSnapshot()
  const { run } = useRun()
  const { unifiedMarkdown, unifiedBy } = run.delivery.status
  if (!unifiedMarkdown) return null
  const obstacle = planObstacle(snapshot)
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
        {snapshot.project && (
          <Button
            variant="primary"
            icon="plan"
            disabled={obstacle !== null}
            title={obstacle ?? t('把目标和结论填入计划，由你确认后起草')}
            onPress={() => draftPlanFrom(studio, run)}
          >
            {t('转为实施计划')}
          </Button>
        )}
      </Row>
      <div ref={body} className="cv-document">
        <Markdown source={unifiedMarkdown} />
      </div>
    </Card>
  )
}

function Lineage({ body }: { body: RefObject<HTMLDivElement | null> }) {
  const { lineage } = useRun().run.delivery.status
  if (!lineage.length) return null
  const show = (heading: string) => {
    const headings = [...(body.current?.querySelectorAll('h2, h3') ?? [])]
    const target = headings.find((element) => headingKey(element.textContent ?? '') === headingKey(heading))
    target?.scrollIntoView({ block: 'start' })
  }
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[17px]">{t('章节溯源')}</h2>
      <ol className="cv-lineage">
        {lineage.map((section, index) => (
          <li key={index}>
            <button type="button" className="text-left font-medium hover:text-accent" onClick={() => show(section.heading)}>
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
    </section>
  )
}

export function ResultColumn() {
  const body = useRef<HTMLDivElement>(null)
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Summary />
      <ResolutionTable />
      <UnifiedResult body={body} />
      <Lineage body={body} />
    </div>
  )
}
