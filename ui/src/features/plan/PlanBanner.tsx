/** One line above the studio while a code plan is under way or waits for the user. */
import { useIsDrafting, useSnapshot, useStudio } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Badge, Button } from '../../components/ui'
import { isAdvancing, readAutomation } from '../../state/automation'
import { isWaiting, planWait } from '../../state/quota'
import { planAttention, readPlan } from '../../state/room-views'
import { AutomationLine } from '../automation/AutomationLine'
import { isHalfway } from '../automation/automation-controls'
import { PlanWait } from '../quota/PlanWait'
import { PLAN_STATE_LABELS, ROOM_STATUS_LABELS } from '../labels'
import { t } from '../../i18n'

const OPEN_STATUSES = new Set(['planning', 'draft', 'running', 'blocked', 'failed'])

export function PlanBanner() {
  const { navigate } = useStudio()
  const snapshot = useSnapshot()
  const plan = readPlan(snapshot)
  const isDrafting = useIsDrafting()
  const wait = isDrafting ? null : planWait(snapshot, plan)
  // A blocked task needs the user even while another one waits.
  const isPaused = isWaiting(wait) && plan?.status !== 'blocked'
  const attention = isDrafting ? null : planAttention(plan)
  const isMergeable = attention === 'mergeable'
  const isStopped = !isDrafting && isHalfway(plan)
  if (!isDrafting && !wait && !isMergeable && !isStopped && !OPEN_STATUSES.has(plan?.status ?? '')) return null
  const status = isDrafting ? 'planning' : (plan?.status ?? '')
  // Right after a click, the engine may not have reported the new draft yet.
  const isCurrent = !isDrafting || isAdvancing(readAutomation(snapshot))
  const needsUser = !isPaused && (wait !== null || attention !== null || status === 'failed')
  const label = wait && plan?.status !== 'blocked' ? ROOM_STATUS_LABELS[isPaused ? 'waiting' : 'blocked'] : PLAN_STATE_LABELS[status]
  return (
    <section id="plan-banner" className="plan-banner" data-attention={needsUser} aria-label={t('代码执行计划')}>
      <Icon name="plan" />
      <span className="min-w-0 truncate font-medium">
        {plan?.version ? t('代码执行计划 v{version}', { version: plan.version }) : t('代码执行计划')}
      </span>
      <Badge tone={needsUser ? 'warn' : isPaused || isStopped ? 'neutral' : 'good'}>
        {isMergeable ? ROOM_STATUS_LABELS.mergeable : label}
      </Badge>
      <span className="flex-1" />
      <Button variant={needsUser ? 'primary' : 'outline'} trailingIcon="arrowRight" onPress={() => navigate('plan')}>
        {attention === 'draft' ? t('查看与审批') : t('查看计划')}
      </Button>
      {wait && (
        <div className="basis-full border-t border-line pt-2">
          <PlanWait wait={wait} isInline />
        </div>
      )}
      {isCurrent && (
        <div className="basis-full empty:hidden">
          <AutomationLine />
        </div>
      )}
    </section>
  )
}
