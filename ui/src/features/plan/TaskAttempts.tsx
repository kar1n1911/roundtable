/** What the team tried on one task, and what the reviewer suggested without objecting. */
import { StepText } from '../../components/StepText'
import { FailureText } from '../../components/FailureText'
import { Badge, Disclosure, Row } from '../../components/ui'
import { attemptWorkText } from '../../state/plan-workload'
import type { PlanTaskAttempt, PlanTaskProgress } from '../../state/room-views'
import { formatElapsed } from '../convergence/run-view'
import { FAILURE_LABELS, PLAN_STATE_LABELS, joinParts } from '../labels'
import { t } from '../../i18n'

const resultOf = ({ state, kind }: PlanTaskAttempt): string =>
  (state === 'failed' ? FAILURE_LABELS[kind] : PLAN_STATE_LABELS[state]) ?? (kind || state)

export function Attempt({ attempt }: { attempt: PlanTaskAttempt }) {
  const work = attemptWorkText(attempt.work)
  return (
    <li className="flex flex-col gap-1">
      <Row>
        <span>{t('第 {number} 稿', { number: attempt.attempt })}</span>
        <Badge tone={attempt.state === 'integrated' ? 'good' : attempt.state === 'failed' ? 'warn' : 'neutral'}>
          {resultOf(attempt)}
        </Badge>
        <span className="text-xs text-muted tabular-nums">
          {joinParts(
            attempt.calls > 0 && t('调用 {count} 次', { count: attempt.calls }),
            attempt.elapsedMs > 0 && formatElapsed(attempt.elapsedMs),
          )}
        </span>
      </Row>
      {work && <p className="text-xs break-words text-muted">{work}</p>}
      {attempt.error && <FailureText text={attempt.error} />}
    </li>
  )
}

export function TaskAttempts({ progress }: { progress: PlanTaskProgress }) {
  const { attempts, notes } = progress
  // One draft that passed is the normal case and says nothing new.
  const isWorthShowing = attempts.length > 1 || attempts.some(({ state }) => state !== 'integrated')
  return (
    <>
      {notes.length > 0 && (
        <Disclosure summary={t('复核建议（不影响通过）')} defaultOpen>
          {notes.map((note, index) => (
            <StepText key={index} source={note} />
          ))}
        </Disclosure>
      )}
      {isWorthShowing && (
        <Disclosure summary={t('尝试记录 · {count} 稿', { count: attempts.length })}>
          <ol className="flex flex-col gap-3 border-l-2 border-line pl-3">
            {attempts.map((attempt, index) => (
              <Attempt key={index} attempt={attempt} />
            ))}
          </ol>
        </Disclosure>
      )}
    </>
  )
}
