/** Nothing runs before the user approves exactly the draft on this page, unless the settings allow it. */
import { useSnapshot, useStudio } from '../../app/studio'
import { Button, Card, Hint, Row, Warning } from '../../components/ui'
import { readAutomation } from '../../state/automation'
import { engineText } from '../../state/errors'
import type { PlanView } from '../../state/room-views'
import { AutoApproveHint, DraftReviewNote } from '../automation/DraftReviewNote'
import { approvePlan } from '../automation/automation-controls'
import { t } from '../../i18n'

export function ApprovalGate({ plan, repo }: { plan: PlanView; repo: string }) {
  const studio = useStudio()
  const snapshot = useSnapshot()
  const { room, online } = snapshot
  const isVerifiable = plan.specHash !== ''
  const repairs = readAutomation(snapshot).enabled ? 3 : 1
  return (
    <Card attention className="flex flex-col gap-3">
      <Row className="justify-between">
        <h3 className="text-[17px]">{t('等你批准')}</h3>
        {plan.forecast && <span className="font-mono text-xs text-muted">{engineText(plan.forecast)}</span>}
      </Row>
      <DraftReviewNote plan={plan} />
      <Hint>
        {t('批准后，成员可以读取项目中已跟踪的源码（不含 .env 等保留文件），并把源码、改动和测试日志发送给对应模型，但只能修改所列文件。测试以你的本机权限运行，新代码可访问本机和网络。改动只写入隔离副本，完成后提交到新的本地分支，不会自动推送或合并。')}
      </Hint>
      <Hint>
        {t('批准也包含任务内的自动返工：检查或复核未通过时，每项任务最多返工 {count} 次，仍不通过才交给你。', { count: repairs })}
      </Hint>
      {!isVerifiable && <Warning>{t('草案缺少校验值，暂时不能批准，请重新起草。')}</Warning>}
      <Row>
        <Button
          variant="primary"
          icon="check"
          disabled={!online || !isVerifiable}
          onPress={() => approvePlan(studio, room, repo, plan)}
        >
          {t('批准并执行 v{version}', { version: plan.version })}
        </Button>
      </Row>
      <AutoApproveHint />
    </Card>
  )
}
