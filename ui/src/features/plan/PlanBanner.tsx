/** One line above the studio while a code plan is under way or waits for the user. */
import { useIsDrafting, useSnapshot, useStudio } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Badge, Button } from '../../components/ui'
import { isAdvancing, readAutomation } from '../../state/automation'
import { planAttention, readPlan } from '../../state/room-views'
import { AutomationLine } from '../automation/AutomationLine'
import { isHalfway } from '../automation/automation-controls'
import { PLAN_STATE_LABELS, ROOM_STATUS_LABELS } from '../labels'
import { t } from '../../i18n'

const OPEN_STATUSES = new Set(['planning', 'draft', 'running', 'blocked', 'failed'])

export function PlanBanner() {
  const { navigate } = useStudio()
  const snapshot = useSnapshot()
  const plan = readPlan(snapshot)
  const isDrafting = useIsDrafting()
  const attention = isDrafting ? null : planAttention(plan)
  const isMergeable = attention === 'mergeable'
  const isStopped = !isDrafting && isHalfway(plan)
  if (!isDrafting && !isMergeable && !isStopped && !OPEN_STATUSES.has(plan?.status ?? '')) return null
  const status = isDrafting ? 'planning' : (plan?.status ?? '')
  // Right after a click, the engine may not have reported the new draft yet.
  const isCurrent = !isDrafting || isAdvancing(readAutomation(snapshot))
  const needsUser = attention !== null || status === 'failed'
  return (
    <section id="plan-banner" className="plan-banner" data-attention={needsUser} aria-label={t('代码执行计划')}>
      <Icon name="plan" />
      <span className="min-w-0 truncate font-medium">
        {plan?.version ? t('代码执行计划 v{version}', { version: plan.version }) : t('代码执行计划')}
      </span>
      <Badge tone={needsUser ? 'warn' : isStopped ? 'neutral' : 'good'}>
        {isMergeable ? ROOM_STATUS_LABELS.mergeable : PLAN_STATE_LABELS[status]}
      </Badge>
      <span className="flex-1" />
      <Button variant={needsUser ? 'primary' : 'outline'} trailingIcon="arrowRight" onPress={() => navigate('plan')}>
        {attention === 'draft' ? t('查看与审批') : t('查看计划')}
      </Button>
      {isCurrent && (
        <div className="basis-full empty:hidden">
          <AutomationLine />
        </div>
      )}
    </section>
  )
}
