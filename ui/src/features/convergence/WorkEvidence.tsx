import { Markdown } from '../../components/Markdown'
import { StepText } from '../../components/StepText'
import { Badge, Disclosure, Hint, Row } from '../../components/ui'
import type { PeerConsult, WorkAttempt, WorkItem } from '../../protocol/types'
import { Elapsed, ItemLink, Peer, Section, VerdictTag } from './bits'
import { formatElapsed, isContested } from './run-view'
import { t } from '../../i18n'

function Consult({ consult }: { consult: PeerConsult }) {
  return (
    <li className="cv-box">
      <Row>
        <Peer name={consult.fromPeer} />
        <span className="font-mono text-xs text-muted">@{consult.toPeer}</span>
        {consult.toWorkItem && <ItemLink name={consult.toWorkItem} />}
      </Row>
      <Markdown source={consult.question} />
      <div className="flex flex-col gap-2 border-t border-line pt-2">
        <Row>
          <Peer name={consult.toPeer} />
          <Elapsed>{formatElapsed(consult.durationMs)}</Elapsed>
        </Row>
        {consult.reply ? <Markdown source={consult.reply} /> : <Hint>{t('等待回答')}</Hint>}
      </div>
    </li>
  )
}

/** One draft and the verdict on it. Only the latest draft starts open, the verdicts always show. */
function Attempt({ attempt, isLatest }: { attempt: WorkAttempt; isLatest: boolean }) {
  const { review } = attempt
  return (
    <li className="flex flex-col gap-2">
      <Row>
        <strong className="font-medium">{t('第 {count} 稿', { count: attempt.attempt })}</strong>
        <Peer name={attempt.worker} company={attempt.workerCompany} />
        <Elapsed>{formatElapsed(attempt.durationMs)}</Elapsed>
      </Row>
      {attempt.outputMarkdown && (
        <Disclosure summary={t('原文')} defaultOpen={isLatest}>
          <Markdown source={attempt.outputMarkdown} />
        </Disclosure>
      )}
      {review ? (
        <div className="cv-review" data-verdict={review.verdict}>
          <Row>
            <VerdictTag verdict={review.verdict} />
            <Peer name={review.reviewer} company={review.reviewerCompany} />
            {review.reviewerCompany !== attempt.workerCompany && <Badge tone="info">{t('跨公司')}</Badge>}
            <Elapsed>{formatElapsed(review.durationMs)}</Elapsed>
          </Row>
          <Markdown source={review.critique} />
        </div>
      ) : (
        <Hint>{t('等待复核')}</Hint>
      )}
    </li>
  )
}

export function WorkEvidence({ item }: { item: WorkItem }) {
  const { spec, status } = item
  return (
    <>
      {spec.scope && (
        <Section title={t('范围')}>
          <StepText source={spec.scope} markdown />
        </Section>
      )}
      {spec.contract && (
        <Section title={t('任务约定')}>
          <StepText source={spec.contract} markdown />
        </Section>
      )}
      {spec.deps.length > 0 && (
        <Row>
          <span className="text-muted">{t('依赖')}</span>
          {spec.deps.map((dep) => (
            <ItemLink key={dep} name={dep} />
          ))}
        </Row>
      )}
      {status.consults.length > 0 && (
        <Section title={t('向同伴提问')}>
          <ul className="flex flex-col gap-2">
            {status.consults.map((consult, index) => (
              <Consult key={index} consult={consult} />
            ))}
          </ul>
        </Section>
      )}
      <Section
        title={t('撰写与复核')}
        aside={isContested(item) && <Badge tone="warn">{t('复核者仍有异议')}</Badge>}
      >
        {status.attempts.length === 0 && <Hint>{t('这一步还没有内容。')}</Hint>}
        <ol className="flex flex-col gap-5">
          {status.attempts.map((attempt, index) => (
            // A newer draft closes the one before it.
            <Attempt
              key={`${attempt.attempt}/${status.attempts.length}`}
              attempt={attempt}
              isLatest={index === status.attempts.length - 1}
            />
          ))}
        </ol>
      </Section>
    </>
  )
}
