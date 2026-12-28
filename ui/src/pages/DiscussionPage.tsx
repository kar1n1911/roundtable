/** 「讨论 · 协同」: the room's timeline and a composer with @mentions. */
import { useRef } from 'react'
import { useRoomForm, useSnapshot, useStudio } from '../app/studio'
import { Markdown } from '../components/Markdown'
import { PageFrame } from '../components/PageFrame'
import { TextArea } from '../components/fields'
import { Badge, Button, Card, Disclosure, Hint, Prose, Row } from '../components/ui'
import { PHASE_LABELS, formatEventTime, shorten } from '../features/labels'
import { TASK_OP_LABELS } from '../features/tasks/task-rules'
import { type BoardEvent, DEFAULT_USER_NAME, type MemberRecord, type TaskBoardOp } from '../protocol/types'
import { isRoomBusy } from '../state/room-views'
import { localizedLabels, t } from '../i18n'

const COLLAPSE_LENGTH = 3000
const WORKING_STATE = '工作中'
const EVENT_LABELS: Readonly<Record<string, string>> = localizedLabels({
  task: '新任务',
  question: '研究题目',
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

function Composer({ members }: { members: MemberRecord[] }) {
  const { controller, store } = useStudio()
  const { room, online } = useSnapshot()
  const [text, setText] = useRoomForm('discussion', '')
  const field = useRef<HTMLTextAreaElement>(null)

  async function send(): Promise<void> {
    if (!online) return
    const body = text.trim()
    if (!body) throw new Error(t('请先输入内容'))
    await controller.execute({ domain: 'discussion', payload: { action: 'say', room, body } })
    store.clearSentText(room, 'discussion', body)
  }

  /** Inserts at the caret, separated from the surrounding text. */
  function insertMention(name: string): void {
    const element = field.current
    if (!element) return
    const before = element.value.slice(0, element.selectionStart)
    const separator = before && !/\s$/.test(before) ? ' ' : ''
    const mention = `${separator}@${name} `
    setText(before + mention + element.value.slice(element.selectionEnd))
    const caret = before.length + mention.length
    // React writes the new value first; only then can the caret move behind the mention.
    setTimeout(() => {
      element.focus()
      element.setSelectionRange(caret, caret)
    })
  }

  return (
    <Card className="flex flex-col gap-2">
      <TextArea
        ref={field}
        id="discussion-message"
        label={t('讨论内容')}
        className="input-bare"
        value={text}
        maxLength={4000}
        rows={2}
        placeholder={t('向团队发言，@ 可指定成员，写「大家」请全员回应')}
        onChange={setText}
        onSubmit={send}
      />
      <Row className="gap-1">
        {members.map(({ who }) => (
          <Button key={who} variant="ghost" title={t('请 {who} 回应', { who })} onPress={() => insertMention(who)}>
            @{who}
          </Button>
        ))}
        <span className="flex-1" />
        <Button
          variant="primary"
          trailingIcon="arrowUp"
          disabled={!online}
          title="Cmd / Ctrl + Enter"
          onPress={send}
        >
          {t('发送')}
        </Button>
      </Row>
    </Card>
  )
}

export function DiscussionPage() {
  const snapshot = useSnapshot()
  const members = snapshot.peers.filter((member) => !member.paused)
  const working = members.filter((member) => member.state === WORKING_STATE)
  const footer = isRoomBusy(snapshot) ? (
    <Hint>{t('研究或计划进行中，结束后可继续讨论。')}</Hint>
  ) : (
    <Composer members={members} />
  )
  return (
    <PageFrame footer={footer} followKey={snapshot.events.at(-1)?.seq ?? 0}>
      {!snapshot.events.length && <Hint>{t('还没有讨论。')}</Hint>}
      <ol className="flex flex-col gap-1">
        {snapshot.events.map((event) => (
          <Message key={event.seq} event={event} />
        ))}
      </ol>
      {working.map(({ who }) => (
        <Hint key={who}>{t('{who} 正在回复…', { who })}</Hint>
      ))}
    </PageFrame>
  )
}
