/** Questions about a stage and their answers. */
import { useStudioState } from '../../app/studio'
import { Markdown } from '../../components/Markdown'
import { Disclosure, Hint, Prose, Row } from '../../components/ui'
import type { StageExplanation } from '../../protocol/types'
import type { PendingQuestion } from '../../state/store'
import { splitAttachments } from './attachments'
import { Elapsed, Peer, Section, useRun } from './bits'
import { type Selection, formatElapsed } from './run-view'
import { explanationsOf, pendingFor } from './stage-target'
import { t } from '../../i18n'

function Answer({ entry, isLatest }: { entry: StageExplanation; isLatest: boolean }) {
  return (
    <li className="cv-box">
      <Disclosure summary={<span className="font-medium text-ink">{splitAttachments(entry.question).text}</span>} defaultOpen={isLatest}>
        <Row>
          <Peer name={entry.answeredBy} company={entry.company} />
          <Elapsed>{formatElapsed(entry.durationMs)}</Elapsed>
        </Row>
        <Markdown source={entry.answerMarkdown} />
      </Disclosure>
    </li>
  )
}

function Pending({ asking }: { asking: PendingQuestion }) {
  return (
    <li className="cv-box" role="status">
      <Prose className="font-medium">{splitAttachments(asking.question).text}</Prose>
      <span className="flex items-center gap-2 text-muted">
        <span className="pulse size-2 shrink-0 rounded-full bg-accent" />
        {asking.answerLost ? t('仍在解释，完成后会自动显示') : t('正在解释…')}
      </span>
    </li>
  )
}

export function StageDialogue({ selection }: { selection: Selection }) {
  const { run } = useRun()
  const asking = useStudioState((state) => state.convergence.asking)
  const answers = explanationsOf(run, selection)
  const pending = pendingFor(asking, run, selection)
  if (!answers.length && !pending) return null
  return (
    <Section title={t('阶段问答解释')} aside={answers.length > 0 && <Hint>{answers.length}</Hint>}>
      {/* The newest answer comes first and is open. */}
      <ol className="flex flex-col gap-2">
        {pending && <Pending asking={pending} />}
        {[...answers].reverse().map((entry, index) => (
          <Answer key={entry.id} entry={entry} isLatest={index === 0} />
        ))}
      </ol>
    </Section>
  )
}
