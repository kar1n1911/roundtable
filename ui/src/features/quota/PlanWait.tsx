/** A draft or plan that waits for quota. When its basis has changed, it can be written again. */
import { useSnapshot, useStudio } from '../../app/studio'
import { Button } from '../../components/ui'
import { t } from '../../i18n'
import type { QuotaWait } from '../../protocol/types'
import { rewritePlan } from '../plan/plan-recovery'
import { QuotaWaitBody, QuotaWaitCard } from './QuotaWaitCard'

interface PlanWaitProps {
  wait: QuotaWait
  /** Inside the banner, which has a frame already. */
  isInline?: boolean
}

export function PlanWait({ wait, isInline = false }: PlanWaitProps) {
  const studio = useStudio()
  const { room, online, project } = useSnapshot()
  const Frame = isInline ? QuotaWaitBody : QuotaWaitCard
  return (
    <Frame wait={wait}>
      {wait.state === 'needs_user' && project && (
        <Button icon="pencil" disabled={!online} onPress={() => rewritePlan(studio, room, project.path)}>
          {t('重新起草')}
        </Button>
      )}
    </Frame>
  )
}
