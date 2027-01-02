/** What the plan is for. A goal of many pages starts with its beginning only. */
import { useMemo, useState } from 'react'
import { StepBlocks, StepText } from '../../components/StepText'
import { isLongText, previewSteps } from '../../components/step-preview'
import { hasSteps, splitSteps } from '../../components/step-text'
import { Button, Hint, Prose } from '../../components/ui'
import { t } from '../../i18n'

/** A sentence is a title. Steps and long texts are set as text. */
export function PlanGoal({ goal }: { goal: string }) {
  const blocks = useMemo(() => splitSteps(goal), [goal])
  const [isWhole, setIsWhole] = useState(false)
  const isLong = isLongText(blocks)
  if (!isLong && !hasSteps(blocks)) {
    return <h2 className="text-[22px] leading-snug break-words whitespace-pre-wrap">{goal}</h2>
  }
  const shown = isLong && !isWhole ? previewSteps(blocks) : blocks
  return (
    <div className="flex flex-col items-start gap-1">
      <div role="heading" aria-level={2} className="text-base font-medium">
        {hasSteps(shown) ? <StepBlocks blocks={shown} /> : <Prose>{shown.map(({ text }) => text).join('\n')}</Prose>}
      </div>
      {isLong && (
        <Button variant="ghost" onPress={() => setIsWhole(!isWhole)}>
          {isWhole ? t('收起') : t('显示全部')}
        </Button>
      )}
    </div>
  )
}

export function PlanConstraints({ constraints }: { constraints: string }) {
  if (!constraints.includes('\n') && !hasSteps(splitSteps(constraints))) {
    return <Hint>{t('约束 · {constraints}', { constraints })}</Hint>
  }
  return (
    <div className="flex flex-col gap-1 text-[13px] text-muted">
      <span className="font-medium">{t('约束')}</span>
      <StepText source={constraints} />
    </div>
  )
}
