/** The code plan, over the studio: check and approve a drafted plan, follow it, take the delivery. */
import { useIsDrafting, useSnapshot, useStudio } from '../app/studio'
import { PageFrame } from '../components/PageFrame'
import { StepText } from '../components/StepText'
import { hasSteps, splitSteps } from '../components/step-text'
import { FailureText } from '../components/FailureText'
import { Badge, Button, Disclosure, Hint, Prose, Row } from '../components/ui'
import { PLAN_STATE_LABELS } from '../features/labels'
import { AutoModeSwitch } from '../features/automation/AutoModeSwitch'
import { AutomationLine } from '../features/automation/AutomationLine'
import { ApprovalGate } from '../features/plan/ApprovalGate'
import { DraftingBanner, RevisionForm } from '../features/plan/DraftForms'
import { BlockedGate } from '../features/plan/BlockedGate'
import { PlanDelivery } from '../features/plan/PlanDelivery'
import { isReplaceable } from '../features/plan/plan-drafting'
import { needsRecovery } from '../features/plan/plan-recovery'
import { PlanTasks } from '../features/plan/PlanTasks'
import { type PlanView, readPlan, readStudy } from '../state/room-views'
import { t } from '../i18n'

const ATTENTION_STATUSES = new Set(['draft', 'blocked', 'failed'])

/** A sentence is a title. Steps are set as text. */
function PlanGoal({ goal }: { goal: string }) {
  if (!hasSteps(splitSteps(goal))) {
    return <h2 className="text-[22px] leading-snug break-words whitespace-pre-wrap">{goal}</h2>
  }
  return (
    <div role="heading" aria-level={2} className="text-base font-medium">
      <StepText source={goal} />
    </div>
  )
}

function PlanConstraints({ constraints }: { constraints: string }) {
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

function PlanHeader({ plan, isDrafting }: { plan: PlanView; isDrafting: boolean }) {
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
  return (
    <header className="flex flex-col gap-2">
      <Row>
        <span className="font-mono text-muted">{t('计划 v{version}', { version: plan.version })}</span>
        <Badge tone={ATTENTION_STATUSES.has(plan.status) ? 'warn' : 'good'}>
          {PLAN_STATE_LABELS[plan.status] ?? plan.status}
        </Badge>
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
      {goal && <PlanGoal goal={goal} />}
      {spec?.constraints.trim() && <PlanConstraints constraints={spec.constraints} />}
      {plan.error && <FailureText text={plan.error} />}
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

function PlanContent({ plan, repo, isDrafting }: { plan: PlanView; repo: string; isDrafting: boolean }) {
  const awaitsApproval = plan.status === 'draft' && !isDrafting
  return (
    <>
      <PlanHeader plan={plan} isDrafting={isDrafting} />
      {awaitsApproval && <ApprovalGate plan={plan} repo={repo} />}
      {needsRecovery(plan) && !isDrafting && <BlockedGate plan={plan} repo={repo} />}
      {plan.status === 'done' && <PlanDelivery plan={plan} />}
      {plan.spec && <PlanTasks key={JSON.stringify([repo, plan.version, plan.specHash])} plan={plan} />}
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
  if (readStudy(snapshot)?.active && plan?.status !== 'running') {
    return (
      <PageFrame>
        <BackLink />
        <Hint>{t('独立研究结束后可生成或修订计划。')}</Hint>
      </PageFrame>
    )
  }
  return (
    <PageFrame wide>
      <BackLink />
      {isDrafting && <DraftingBanner />}
      {plan && <PlanContent plan={plan} repo={repo} isDrafting={isDrafting} />}
      {!plan && !isDrafting && <Hint>{t('新的代码计划从工作台的统一结果发起。')}</Hint>}
    </PageFrame>
  )
}
