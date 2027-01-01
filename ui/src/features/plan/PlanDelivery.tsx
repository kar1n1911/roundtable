/** Delivered work: summary, fast-forward merge and the Git patch. */
import { useAsyncResource, useSnapshot, useStudio } from '../../app/studio'
import { DiffViewer } from '../../components/DiffViewer'
import { StepText } from '../../components/StepText'
import { Button, Card, Hint, Prose, ResourceStatus, Row } from '../../components/ui'
import type { PlanBranchView, PlanView } from '../../state/room-views'
import { t } from '../../i18n'

function branchStatus(branch: PlanBranchView): string {
  if (branch.state === 'merged') return t('已合入当前代码 · 分支 {name}', { name: branch.name })
  if (branch.state === 'deleted') return t('分支 {name} 已删除，改动没有合入', { name: branch.name })
  return t('已提交到分支 {name}（未合并）', { name: branch.name })
}

function MergeControls({ plan, branch }: { plan: PlanView; branch: PlanBranchView }) {
  const { controller, confirm } = useStudio()
  const { room, online } = useSnapshot()
  const target = branch.target.replace('refs/heads/', '') || t('当前分支')
  const askToMerge = () =>
    confirm({
      message: t('将 {name} 快进合入{target}？只改本地，不推送。', { name: branch.name, target }),
      confirmLabel: t('合入'),
      onConfirm: () =>
        controller.execute({
          domain: 'plan',
          payload: { action: 'fast_forward_merge', room, version: plan.version },
        }),
    })
  return (
    <>
      <Row>
        <Button variant="primary" icon="merge" disabled={!online} onPress={askToMerge}>
          {t('合入当前分支')}
        </Button>
      </Row>
      <Hint>{t('仅在可以快进时合入。合入前，新计划仍从当前代码开始。')}</Hint>
    </>
  )
}

function DeliveredDiff({ plan }: { plan: PlanView }) {
  const { bridge } = useStudio()
  const { room, project } = useSnapshot()
  const { branch, version } = plan
  const key = [room, version, branch?.commit, branch?.state].join('/')
  const { data, failure, retry } = useAsyncResource(key, () => bridge.request('plan.diff', { room }))
  if (data) return <DiffViewer diff={data} projectPath={project?.path ?? null} />
  return (
    <ResourceStatus
      failure={failure && t('未能读取改动 · {failure}', { failure })}
      loadingText={t('正在读取改动…')}
      retry={retry}
    />
  )
}

export function PlanDelivery({ plan }: { plan: PlanView }) {
  const { branch } = plan
  const isOpen = branch !== null && branch.state !== 'merged' && branch.state !== 'deleted'
  return (
    <>
      <Card attention={isOpen} className="flex flex-col gap-2">
        <h3 className="text-[17px]">{t('交付结果')}</h3>
        {plan.summary && <StepText source={plan.summary} />}
        {branch && (
          <Prose className={branch.state === 'deleted' ? 'text-warn' : 'text-good'}>
            {branchStatus(branch)}
          </Prose>
        )}
        {isOpen && <MergeControls plan={plan} branch={branch} />}
      </Card>
      <DeliveredDiff plan={plan} />
    </>
  )
}
