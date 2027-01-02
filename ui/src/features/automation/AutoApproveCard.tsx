/** The setting that lets reviewed plans run without the user's approval. It applies to all projects. */
import { useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { Checkbox } from '../../components/fields'
import { Card, Hint } from '../../components/ui'
import { readAutomation } from '../../state/automation'
import { requestAutoApprove } from './automation-controls'
import { t } from '../../i18n'

export function AutoApproveCard() {
  const studio = useStudio()
  const snapshot = useSnapshot()
  const isSubmitting = useStudioState(({ submitting }) => submitting.has(snapshot.room))
  return (
    <Card className="flex flex-col gap-2">
      <Checkbox
        id="auto-approve"
        label={t('自动模式下免人工批准代码计划')}
        checked={readAutomation(snapshot).allowAutoApprove}
        disabled={!snapshot.online || isSubmitting}
        onChange={(allowed) => void studio.run(() => requestAutoApprove(studio, allowed))}
      />
      <Hint>
        {t(
          '对所有项目生效，默认关闭。系统级沙箱完成前，模型编写的检查脚本和项目测试会以你的本机权限运行。勾选后，经另一位独立模型审稿通过，且不含 CI、发布或部署配置的草案会自动批准并执行。最终合入仍由你决定。',
        )}
      </Hint>
    </Card>
  )
}
