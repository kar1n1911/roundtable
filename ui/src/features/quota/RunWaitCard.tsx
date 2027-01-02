/** A convergence run that waits for quota. It can also be given up here. */
import { useSnapshot, useStudio } from '../../app/studio'
import { Button, Card, Hint, Row } from '../../components/ui'
import { t } from '../../i18n'
import type { RunSnapshot } from '../../protocol/types'
import { runWait } from '../../state/quota'
import { QuotaWaitCard } from './QuotaWaitCard'

export function RunWaitCard({ run }: { run: RunSnapshot }) {
  const { convergence, confirm } = useStudio()
  const snapshot = useSnapshot()
  if (!run.waiting) return null
  const wait = runWait(snapshot, run)
  const askToCancel = () =>
    confirm({
      message: t('取消这次运行？已完成的步骤仍可查看，但不会再继续。'),
      confirmLabel: t('取消运行'),
      tone: 'danger',
      onConfirm: () => convergence.cancel(),
    })
  const cancel = (
    <Button variant="danger" icon="stop" disabled={!snapshot.online} onPress={askToCancel}>
      {t('取消运行')}
    </Button>
  )
  if (wait) return <QuotaWaitCard wait={wait}>{cancel}</QuotaWaitCard>
  // The record can be lost, and the run has to be cancellable even then.
  return (
    <Card>
      <Row className="justify-between">
        <Hint>{t('{who} 额度已用完', { who: run.waiting.who })}</Hint>
        {cancel}
      </Row>
    </Card>
  )
}
