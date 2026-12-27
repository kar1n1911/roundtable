/** One card of the task board, with the actions the user may take on it. */
import { useSnapshot, useRoomForm, useStudio } from '../../app/studio'
import { TextArea } from '../../components/fields'
import { Button, Card, Disclosure, Prose, Row } from '../../components/ui'
import { type BoardTask, DEFAULT_USER_NAME, type TaskBoardOp } from '../../protocol/types'
import { TASK_OP_LABELS, availableTaskOps } from './task-rules'

/** Submitting needs evidence and asking for changes needs a reason. */
type NoteOp = 'submit' | 'reject'

interface NoteForm {
  op: NoteOp
  text: string
}

const NOTE_HINTS: Record<NoteOp, string> = {
  submit: '提交证据：完成了什么，如何验证',
  reject: '需要修改的原因',
}
const CONFIRM_MESSAGES: Partial<Record<TaskBoardOp, string>> = {
  reclaim: '任务将恢复为待领取，原负责人不再拥有此任务。',
  close: '关闭后任务标记为已完成。',
}
const MAIN_STEPS = new Set<TaskBoardOp>(['claim', 'submit', 'approve'])

function TaskControls({ task }: { task: BoardTask }) {
  const { controller, confirm } = useStudio()
  const { room } = useSnapshot()
  const [note, setNote] = useRoomForm<NoteForm | null>(`task-note:${task.id}`, null)
  const operations = availableTaskOps(task)

  function transition(op: TaskBoardOp, body = ''): Promise<void> {
    const payload = { action: 'transition_task', room, task_id: task.id, op, body } as const
    return controller.execute({ domain: 'discussion', payload })
  }

  function startOperation(op: TaskBoardOp): unknown {
    if (op === 'submit' || op === 'reject') return setNote({ op, text: '' })
    const warning = CONFIRM_MESSAGES[op]
    if (!warning) return transition(op)
    return confirm({
      message: `确认${TASK_OP_LABELS[op]}任务 #${task.id}？${warning}`,
      confirmLabel: TASK_OP_LABELS[op],
      tone: 'danger',
      onConfirm: () => transition(op),
    })
  }

  // The task may have moved on since the form was opened.
  if (note && operations.includes(note.op)) {
    const submit = async () => {
      if (!note.text.trim()) throw new Error('请填写内容')
      await transition(note.op, note.text.trim())
      setNote(null)
    }
    return (
      <div className="flex flex-col gap-2">
        <TextArea
          id="task-note"
          label={NOTE_HINTS[note.op]}
          placeholder={NOTE_HINTS[note.op]}
          value={note.text}
          maxLength={4000}
          onChange={(text) => setNote({ ...note, text })}
          onSubmit={submit}
        />
        <Row>
          <Button variant="primary" onPress={submit}>
            {TASK_OP_LABELS[note.op]}
          </Button>
          <Button onPress={() => setNote(null)}>取消</Button>
        </Row>
      </div>
    )
  }
  return (
    <Row className="gap-1.5">
      {operations.map((op) => (
        <Button
          key={op}
          variant={MAIN_STEPS.has(op) ? 'primary' : 'outline'}
          onPress={() => startOperation(op)}
        >
          {TASK_OP_LABELS[op]}
        </Button>
      ))}
    </Row>
  )
}

export function TaskCard({ task, locked }: { task: BoardTask; locked: boolean }) {
  const isDone = task.state === 'done'
  const owner = task.owner === DEFAULT_USER_NAME ? '我' : task.owner
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex justify-between gap-2 font-mono text-xs text-muted">
        <span>#{task.id}</span>
        <span className="truncate">{owner ?? '待分配'}</span>
      </div>
      <Prose className={isDone ? 'text-muted' : ''}>{task.title}</Prose>
      {task.result && (
        <Disclosure summary="提交说明" defaultOpen={task.state === 'review'}>
          <Prose>{task.result}</Prose>
        </Disclosure>
      )}
      {!locked && !isDone && <TaskControls task={task} />}
    </Card>
  )
}
