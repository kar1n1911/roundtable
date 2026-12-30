/** One line above the studio while a code plan is under way or waits for the user. */
import { useIsDrafting, useSnapshot, useStudio } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Badge, Button } from '../../components/ui'
import { planAttention, readPlan } from '../../state/room-views'
import { PLAN_STATE_LABELS, ROOM_STATUS_LABELS } from '../labels'
import { t } from '../../i18n'

const OPEN_STATUSES = new Set(['planning', 'draft', 'running', 'blocked', 'failed'])

export function PlanBanner() {
  const { navigate } = useStudio()
  const plan = readPlan(useSnapshot())
  const isDrafting = useIsDrafting()
  const attention = isDrafting ? null : planAttention(plan)
  const isMergeable = attention === 'mergeable'
  if (!isDrafting && !isMergeable && !OPEN_STATUSES.has(plan?.status ?? '')) return null
  const status = isDrafting ? 'planning' : (plan?.status ?? '')
  const needsUser = attention !== null || status === 'failed'
  return (
    <section id="plan-banner" className="plan-banner" data-attention={needsUser} aria-label={t('代码执行计划')}>
      <Icon name="plan" />
      <span className="min-w-0 truncate font-medium">
        {plan?.version ? t('代码执行计划 v{version}', { version: plan.version }) : t('代码执行计划')}
      </span>
      <Badge tone={needsUser ? 'warn' : 'good'}>
        {isMergeable ? ROOM_STATUS_LABELS.mergeable : PLAN_STATE_LABELS[status]}
      </Badge>
      <span className="flex-1" />
      <Button variant={needsUser ? 'primary' : 'outline'} trailingIcon="arrowRight" onPress={() => navigate('plan')}>
        {attention === 'draft' ? t('查看与审批') : t('查看计划')}
      </Button>
    </section>
  )
}
