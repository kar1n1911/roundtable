/** The room's messages from earlier versions and from MCP members, to read only. */
import { Markdown } from '../../components/Markdown'
import { Badge, Disclosure, Prose, Row } from '../../components/ui'
import { type BoardEvent, DEFAULT_USER_NAME, type TaskBoardOp } from '../../protocol/types'
import { PHASE_LABELS, formatEventTime, shorten } from '../labels'
import { localizedLabels, t } from '../../i18n'

const COLLAPSE_LENGTH = 3000
const EVENT_LABELS: Readonly<Record<string, string>> = localizedLabels({
  task: '新任务',
  question: '研究题目',
})
const TASK_OP_LABELS = localizedLabels<TaskBoardOp>({
  claim: '领取',
  release: '退回',
  submit: '提交',
  approve: '通过',
  reject: '需修改',
  reclaim: '收回',
  close: '关闭',
})

function eventLabel(event: BoardEvent): string {
  if (event.op === 'say') return ''
  const label =
    EVENT_LABELS[event.op] ??
    PHASE_LABELS[event.op] ??
    TASK_OP_LABELS[event.op as TaskBoardOp] ??
    event.op
  return event.task === null ? label : `${label} #${event.task}`
}

function Message({ event }: { event: BoardEvent }) {
  const isMine = event.who === DEFAULT_USER_NAME
  const label = eventLabel(event)
  const body = isMine ? <Prose>{event.body}</Prose> : <Markdown source={event.body} />
  return (
    <li className={`message flex flex-col gap-1.5 rounded-card px-4 py-3 ${isMine ? 'bg-accent-tint' : ''}`}>
      <Row>
        <strong className="font-medium">{isMine ? t('我') : event.who}</strong>
        {label && <Badge>{label}</Badge>}
        <time className="ml-auto font-mono text-xs text-muted tabular-nums">
          {formatEventTime(event.at)}
        </time>
      </Row>
      {event.body.length > COLLAPSE_LENGTH ? (
        <Disclosure summary={shorten(event.body, 160)}>{body}</Disclosure>
      ) : (
        body
      )}
    </li>
  )
}

export const Timeline = ({ events }: { events: BoardEvent[] }) => (
  <ol className="flex flex-col gap-1">
    {events.map((event) => (
      <Message key={event.seq} event={event} />
    ))}
  </ol>
)
