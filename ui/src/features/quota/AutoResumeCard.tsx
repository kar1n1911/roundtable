/** Whether interrupted work goes on by itself. It applies to all projects. */
import { useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { Checkbox } from '../../components/fields'
import { Card, Hint } from '../../components/ui'
import { t } from '../../i18n'
import { autoResume } from '../../state/quota'

export function AutoResumeCard() {
  const { quota, run } = useStudio()
  const snapshot = useSnapshot()
  const isSubmitting = useStudioState(({ submitting }) => submitting.has(snapshot.room))
  const enabled = autoResume(snapshot)
  if (enabled === null) return null
  return (
    <Card className="flex flex-col gap-2">
      <Checkbox
        id="auto-resume-quota"
        label={t('额度恢复后自动继续（6 小时内）')}
        checked={enabled}
        disabled={!snapshot.online || isSubmitting}
        onChange={(next) => void run(() => quota.setAutoResume(next))}
      />
      <Hint>
        {t(
          '对所有项目生效，默认开启。起草、计划、收敛和研究因额度中断后，从保留的进度接着做，不扩大已批准的范围。恢复时间超过 6 小时，或项目、计划、成员有变化时，等你点击继续。',
        )}
      </Hint>
    </Card>
  )
}
