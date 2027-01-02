/** What the second model said about the draft that waits for approval. */
import { useSnapshot, useStudio } from '../../app/studio'
import { StepText } from '../../components/StepText'
import { Badge, Button, Hint, Row, Warning } from '../../components/ui'
import { type ReviewVerdict, readAutomation } from '../../state/automation'
import type { PlanView } from '../../state/room-views'
import { VERDICT_LABELS, joinParts } from '../labels'
import { t } from '../../i18n'

const TONES = { OK: 'good', OK_WITH_NOTES: 'info', DISPUTE: 'warn' } as const satisfies Record<ReviewVerdict, string>

export function DraftReviewNote({ plan }: { plan: PlanView }) {
  const { enabled, draftReview: review } = readAutomation(useSnapshot())
  // A review counts only for exactly the draft it read.
  if (!review || review.specHash !== plan.specHash) {
    return enabled && <Hint>{t('这份草案没有经过独立审稿：起草时未开自动模式，或没有第二个可确认的模型。')}</Hint>
  }
  return (
    <section aria-label={t('独立审稿')} className="flex flex-col gap-1.5 border-l-2 border-line pl-3">
      <Row>
        <span className="font-medium">{t('独立审稿')}</span>
        <Badge tone={TONES[review.verdict]}>{VERDICT_LABELS[review.verdict]}</Badge>
        <span className="min-w-0 text-xs break-words text-muted">{joinParts(review.reviewer, review.model)}</span>
      </Row>
      {review.notes && <StepText source={review.notes} />}
      {review.sensitive && <Warning>{t('涉及 CI、发布或部署配置，只能由你批准。')}</Warning>}
    </section>
  )
}

/** Shown while automatic mode still stops here once. */
export function AutoApproveHint() {
  const { openSettings } = useStudio()
  const { enabled, allowAutoApprove } = readAutomation(useSnapshot())
  if (!enabled || allowAutoApprove) return null
  return (
    <Row>
      <Hint>{t('自动模式会在这里停一次，等你批准。')}</Hint>
      <Button variant="ghost" trailingIcon="arrowRight" onPress={() => openSettings('seats')}>
        {t('设置免人工批准')}
      </Button>
    </Row>
  )
}
