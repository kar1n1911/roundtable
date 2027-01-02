/** The running study: stages, each seat's state, and the controls to retry, skip or cancel. */
import { useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { Badge, Button, Card, Row } from '../../components/ui'
import type { ResearchCommand } from '../../protocol/types'
import { engineText } from '../../state/errors'
import type { StudySeatView, StudyView } from '../../state/room-views'
import { studyWait } from '../../state/quota'
import { formatTime, joinParts, phaseLabel } from '../labels'
import { QuotaWaitCard } from '../quota/QuotaWaitCard'
import { StageStepper } from './StageStepper'
import { t } from '../../i18n'

/** Fewer than two remaining seats would leave nothing to cross-check. */
function canSkipSeat(study: StudyView): boolean {
  return study.phase !== 'summary' && study.seats.length > 2
}

function seatLabel({ needsRetry, state, submitted }: StudySeatView): string {
  if (needsRetry) return t('需重试')
  if (state === 'cooldown') return t('等待额度')
  return submitted ? t('已提交') : phaseLabel(state) || t('等待')
}

function SeatRow({ seat, study }: { seat: StudySeatView; study: StudyView }) {
  const { controller, confirm } = useStudio()
  const room = useStudioState((state) => state.room)
  const { round } = study
  const attempts = seat.attempts > 1 && t('第 {attempts} 次', { attempts: seat.attempts })
  const isResting = seat.state === 'cooldown'
  const returns = isResting && seat.resetAtMs !== null && t('约 {time} 恢复', { time: formatTime(new Date(seat.resetAtMs)) })
  const send = (action: 'retry_seat' | 'skip_seat') =>
    controller.execute({ domain: 'research', payload: { action, room, round, member: seat.who } })
  const askToSkip = () =>
    confirm({
      message: t('跳过 {who} 在本阶段的作答？这会减少一份独立观点，报告会标为不完整。', { who: seat.who }),
      confirmLabel: t('跳过'),
      tone: 'danger',
      onConfirm: () => send('skip_seat'),
    })
  return (
    <li>
      <Row className="min-h-10 border-t border-line py-1.5">
        <strong className="font-medium">{seat.who}</strong>
        <Badge tone={seat.needsRetry ? 'warn' : 'neutral'}>
          {seatLabel(seat)}
        </Badge>
        <span className="min-w-48 flex-1 text-xs break-words text-muted">
          {seat.reason && (
            <span className={seat.needsRetry ? 'text-warn' : ''}>{engineText(seat.reason)}</span>
          )}
          {seat.reason && (returns || attempts) && ' · '}
          {joinParts(returns, attempts)}
        </span>
        {seat.needsRetry && (
          <Button icon="refresh" onPress={() => send('retry_seat')}>
            {t('重试')}
          </Button>
        )}
        {(seat.needsRetry || isResting) && canSkipSeat(study) && (
          <Button variant="danger" title={t('会减少一份独立观点，报告会标为不完整')} onPress={askToSkip}>
            {t('跳过')}
          </Button>
        )}
      </Row>
    </li>
  )
}

export function StudyProgress({ study }: { study: StudyView }) {
  const { controller, confirm } = useStudio()
  const room = useStudioState((state) => state.room)
  const wait = studyWait(useSnapshot(), study.round)
  const askToCancel = () => {
    const payload: ResearchCommand = { action: 'cancel', room, round: study.round }
    confirm({
      message: t('取消本轮并丢弃未公开稿件？已发送的请求可能继续运行。'),
      confirmLabel: t('取消研究'),
      tone: 'danger',
      onConfirm: () => controller.execute({ domain: 'research', payload }),
    })
  }
  return (
    <Card className="flex flex-col gap-4">
      <StageStepper study={study} isWaiting={wait !== null} />
      {study.active && wait && <QuotaWaitCard wait={wait} />}
      {study.active && study.seats.length > 0 && (
        <ul>
          {study.seats.map((seat) => (
            <SeatRow key={seat.who} seat={seat} study={study} />
          ))}
        </ul>
      )}
      {study.active && (
        <Row>
          <Button variant="danger" icon="stop" disabled={!study.round} onPress={askToCancel}>
            {t('取消研究')}
          </Button>
        </Row>
      )}
    </Card>
  )
}
