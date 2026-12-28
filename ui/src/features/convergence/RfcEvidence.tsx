import { Icon } from '../../components/icons'
import { Markdown } from '../../components/Markdown'
import { CodeBlock, Disclosure, Hint, Row } from '../../components/ui'
import type { PeerCritique } from '../../protocol/types'
import { Elapsed, Peer, Section, VerdictTag, listSource, useRun } from './bits'
import { critiqueSummary, formatElapsed } from './run-view'
import { t } from '../../i18n'

function Points({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null
  return (
    <div>
      <p className="text-xs text-muted">{title}</p>
      <Markdown source={listSource(items)} />
    </div>
  )
}

function Critique({ critique }: { critique: PeerCritique }) {
  const summary = critiqueSummary(critique.rawText)
  return (
    <li className="cv-box">
      <Row>
        <Peer name={critique.reviewer} company={critique.reviewerCompany} />
        <Icon name="arrowRight" size={12} />
        <Peer name={critique.targetPeer} />
        <VerdictTag verdict={critique.verdict} />
        <Elapsed>{formatElapsed(critique.durationMs)}</Elapsed>
      </Row>
      {summary && <Markdown source={summary} />}
      <Points title={t('认同')} items={critique.agreements} />
      <Points title={t('异议')} items={critique.disputes} />
      {critique.rawText && (
        <Disclosure summary={t('原文')}>
          <CodeBlock>{critique.rawText}</CodeBlock>
        </Disclosure>
      )}
    </li>
  )
}

export function RfcEvidence() {
  const { status } = useRun().run.rfc
  if (!status.critiques.length && !status.sharedContract) return <Hint>{t('这一步还没有内容。')}</Hint>
  return (
    <>
      <Section title={t('盲审互评')}>
        <ul className="flex flex-col gap-2">
          {status.critiques.map((critique, index) => (
            <Critique key={index} critique={critique} />
          ))}
        </ul>
      </Section>
      {status.disputesResolved.length > 0 && (
        <Section title={t('统一决定')}>
          <dl className="flex flex-col gap-2">
            {status.disputesResolved.map((dispute, index) => (
              <div key={index}>
                <dt className="font-medium">{dispute.topic}</dt>
                <dd>
                  <Markdown source={dispute.resolution} />
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {status.sharedContract && (
        <Section
          title={t('共同约定')}
          aside={status.synthesizedBy && t('由 {who} 合成', { who: status.synthesizedBy })}
        >
          <Markdown source={status.sharedContract} />
        </Section>
      )}
    </>
  )
}
