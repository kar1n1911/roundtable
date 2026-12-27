/** The running study: stages, each seat's state, and the controls to retry, skip or cancel. */
import { useStudio, useStudioState } from '../../app/studio'
import { Badge, Button, Card, Row } from '../../components/ui'
import type { ResearchCommand } from '../../protocol/types'
import type { StudySeatView, StudyView } from '../../state/room-views'
import { joinParts, phaseLabel } from '../labels'
import { StageStepper } from './StageStepper'

/** Fewer than two remaining seats would leave nothing to cross-check. */
function canSkipSeat(study: StudyView): boolean {
  return study.phase !== 'summary' && study.seats.length > 2
}

function SeatRow({ seat, study }: { seat: StudySeatView; study: StudyView }) {
  const { controller, confirm } = useStudio()
  const room = useStudioState((state) => state.room)
  const { round } = study
  const attempts = seat.attempts > 1 && `第 ${seat.attempts} 次`
  const send = (action: 'retry_seat' | 'skip_seat') =>
    controller.execute({ domain: 'research', payload: { action, room, round, member: seat.who } })
  const askToSkip = () =>
    confirm({
      message: `本轮后续阶段将不再包含 ${seat.who}，报告会标注缺席。`,
      confirmLabel: '跳过',
      tone: 'danger',
      onConfirm: () => send('skip_seat'),
    })
  return (
    <li>
      <Row className="min-h-10 border-t border-line py-1.5">
        <strong className="font-medium">{seat.who}</strong>
        <Badge tone={seat.needsRetry ? 'warn' : 'neutral'}>
          {seat.needsRetry ? '需重试' : phaseLabel(seat.state) || '等待'}
        </Badge>
        <span className="flex-1 text-xs text-muted">{joinParts(seat.reason, attempts)}</span>
        {seat.needsRetry && (
          <Button icon="refresh" onPress={() => send('retry_seat')}>
            重试
          </Button>
        )}
        {seat.needsRetry && canSkipSeat(study) && (
          <Button variant="danger" onPress={askToSkip}>
            跳过
          </Button>
        )}
      </Row>
    </li>
  )
}

export function StudyProgress({ study }: { study: StudyView }) {
  const { controller, confirm } = useStudio()
  const room = useStudioState((state) => state.room)
  const askToCancel = () => {
    const payload: ResearchCommand = { action: 'cancel', room, round: study.round }
    confirm({
      message: '取消本轮并丢弃未公开稿件？已发送的请求可能继续运行。',
      confirmLabel: '取消研究',
      tone: 'danger',
      onConfirm: () => controller.execute({ domain: 'research', payload }),
    })
  }
  return (
    <Card className="flex flex-col gap-4">
      <StageStepper study={study} />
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
            取消研究
          </Button>
        </Row>
      )}
    </Card>
  )
}
