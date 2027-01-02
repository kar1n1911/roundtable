/** The code plan, over the studio: check and approve a drafted plan, follow it, take the delivery. */
import { useState } from 'react'
import { useIsDrafting, useSnapshot, useStudio } from '../app/studio'
import { PageFrame } from '../components/PageFrame'
import type { RevealTarget } from '../components/Progressive'
import { FailureText } from '../components/FailureText'
import { Badge, Button, Disclosure, Hint, Prose, Row } from '../components/ui'
import { PLAN_STATE_LABELS, ROOM_STATUS_LABELS } from '../features/labels'
import { AutoModeSwitch } from '../features/automation/AutoModeSwitch'
import { AutomationLine } from '../features/automation/AutomationLine'
import { ApprovalGate } from '../features/plan/ApprovalGate'
import { DraftingBanner, RevisionForm } from '../features/plan/DraftForms'
import { BlockedGate } from '../features/plan/BlockedGate'
import { PlanDelivery } from '../features/plan/PlanDelivery'
import { isReplaceable } from '../features/plan/plan-drafting'
import { needsRecovery } from '../features/plan/plan-recovery'
import { PlanConstraints, PlanGoal } from '../features/plan/PlanGoal'
import { PlanTasks } from '../features/plan/PlanTasks'
import { PlanWait } from '../features/quota/PlanWait'
import type { QuotaWait } from '../protocol/types'
import { isWaiting, planWait } from '../state/quota'
import { type PlanView, isStudying, readPlan } from '../state/room-views'
import { t } from '../i18n'

const ATTENTION_STATUSES = new Set(['draft', 'blocked', 'failed'])

function PlanHeader({ plan, wait, isDrafting }: { plan: PlanView; wait: QuotaWait | null; isDrafting: boolean }) {
  const { controller, confirm } = useStudio()
  const { room, online } = useSnapshot()
  const askToStop = () =>
    confirm({
      message: t('停止当前计划？已发出的请求可能继续运行。'),
      confirmLabel: t('停止执行'),
      tone: 'danger',
      onConfirm: () => controller.execute({ domain: 'plan', payload: { action: 'stop', room } }),
    })
  const { spec, originalIdea } = plan
  const goal = spec?.goal.trim() || originalIdea.trim()
  const isHalted = wait !== null && plan.status !== 'blocked'
  return (
    <header className="flex flex-col gap-2">
      <Row>
        <span className="font-mono text-muted">{t('计划 v{version}', { version: plan.version })}</span>
        {isHalted ? (
          <Badge tone={isWaiting(wait) ? 'neutral' : 'warn'}>
            {ROOM_STATUS_LABELS[isWaiting(wait) ? 'waiting' : 'blocked']}
          </Badge>
        ) : (
          <Badge tone={ATTENTION_STATUSES.has(plan.status) ? 'warn' : 'good'}>
            {PLAN_STATE_LABELS[plan.status] ?? plan.status}
          </Badge>
        )}
        <span className="flex-1" />
        <AutoModeSwitch />
        {plan.status === 'running' && (
          <Button variant="danger" icon="stop" disabled={!online} onPress={askToStop}>
            {t('停止执行')}
          </Button>
        )}
      </Row>
      {/* While a plan is drafted, the banner above has the line. */}
      {!isDrafting && <AutomationLine />}
      {goal && <PlanGoal key={goal} goal={goal} />}
      {spec?.constraints.trim() && <PlanConstraints constraints={spec.constraints} />}
      {/* The card below explains a wait better than the error does. */}
      {plan.error && !(wait && plan.status === 'stopped') && <FailureText text={plan.error} />}
      {plan.notice && <Hint>{plan.notice}</Hint>}
      {spec && originalIdea && originalIdea !== spec.goal && (
        <Disclosure summary={t('最初的想法')}>
          <Prose>{originalIdea}</Prose>
        </Disclosure>
      )}
    </header>
  )
}

function BackLink() {
  const { navigate } = useStudio()
  return (
    <div>
      <Button variant="ghost" icon="chevronLeft" onPress={() => navigate('studio')}>
        {t('返回工作台')}
      </Button>
    </div>
  )
}

interface PlanContentProps {
  plan: PlanView
  repo: string
  wait: QuotaWait | null
  isDrafting: boolean
}

function PlanContent({ plan, repo, wait, isDrafting }: PlanContentProps) {
  const awaitsApproval = plan.status === 'draft' && !isDrafting
  // Running out of quota is no failure. Only a blocked task still needs its own decision.
  const canRecover = needsRecovery(plan) && !isDrafting && (!wait || plan.status === 'blocked')
  const planKey = JSON.stringify([repo, plan.version, plan.specHash])
  const [target, setTarget] = useState<(RevealTarget & { planKey: string }) | null>(null)
  const showTask = (id: string) => setTarget((last) => ({ id, planKey, seq: (last?.seq ?? 0) + 1 }))
  return (
    <>
      <PlanHeader plan={plan} wait={wait} isDrafting={isDrafting} />
      {wait && <PlanWait wait={wait} />}
      {awaitsApproval && <ApprovalGate plan={plan} repo={repo} />}
      {canRecover && <BlockedGate plan={plan} repo={repo} onShowTask={showTask} />}
      {plan.status === 'done' && <PlanDelivery plan={plan} />}
      {plan.spec && (
        <PlanTasks key={planKey} plan={plan} target={target?.planKey === planKey ? target : null} onShowTask={showTask} />
      )}
      {awaitsApproval && <RevisionForm plan={plan} repo={repo} />}
      {isReplaceable(plan) && !isDrafting && <Hint>{t('新的代码计划从工作台的统一结果发起。')}</Hint>}
    </>
  )
}

export function PlanPage() {
  const snapshot = useSnapshot()
  const isDrafting = useIsDrafting()
  const plan = readPlan(snapshot)
  const repo = snapshot.project?.path
  if (!repo) {
    return (
      <PageFrame>
        <BackLink />
        <Hint>{t('计划需要一个 Git 项目，请先在左侧打开项目目录。')}</Hint>
      </PageFrame>
    )
  }
  if (isStudying(snapshot) && plan?.status !== 'running') {
    return (
      <PageFrame>
        <BackLink />
        <Hint>{t('独立研究结束后可生成或修订计划。')}</Hint>
      </PageFrame>
    )
  }
  const wait = isDrafting ? null : planWait(snapshot, plan)
  return (
    <PageFrame wide>
      <BackLink />
      {isDrafting && <DraftingBanner />}
      {plan && <PlanContent plan={plan} repo={repo} wait={wait} isDrafting={isDrafting} />}
      {!plan && wait && <PlanWait wait={wait} />}
      {!plan && !wait && !isDrafting && <Hint>{t('新的代码计划从工作台的统一结果发起。')}</Hint>}
    </PageFrame>
  )
}
