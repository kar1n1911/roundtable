/** 「任务看板」: the room's shared board, one column per state. */
import { useRoomForm, useSnapshot, useStudio } from '../app/studio'
import { PageFrame } from '../components/PageFrame'
import { Segmented, TextArea } from '../components/fields'
import { Button, Card, Hint, Row } from '../components/ui'
import { TaskCard } from '../features/tasks/TaskCard'
import { TASK_STATE_LABELS } from '../features/tasks/task-rules'
import { type BoardTask, DEFAULT_USER_NAME } from '../protocol/types'
import { isRoomBusy } from '../state/room-views'
import { t } from '../i18n'

type TaskFilter = 'all' | 'mine' | 'waiting'
const filters = (): { value: TaskFilter; label: string }[] => [
  { value: 'all', label: t('全部') },
  { value: 'mine', label: t('我负责的') },
  { value: 'waiting', label: t('等我复核') },
]

function matchesFilter(task: BoardTask, filter: TaskFilter): boolean {
  const isMine = task.owner === DEFAULT_USER_NAME
  if (filter === 'mine') return isMine
  if (filter === 'waiting') return task.state === 'review' && !isMine
  return true
}

function TaskComposer() {
  const { controller, store } = useStudio()
  const { room, online } = useSnapshot()
  const [title, setTitle] = useRoomForm('tasks', '')
  const create = async () => {
    if (!online) return
    const text = title.trim()
    if (!text) throw new Error(t('请先输入任务说明'))
    const payload = { action: 'create_task', room, title: text } as const
    await controller.execute({ domain: 'discussion', payload })
    store.clearSentText(room, 'tasks', text)
  }
  return (
    <Card className="flex items-end gap-2">
      <TextArea
        id="task-title"
        label={t('任务说明')}
        className="input-bare"
        value={title}
        maxLength={4000}
        rows={2}
        placeholder={t('输入任务说明…')}
        onChange={setTitle}
        onSubmit={create}
      />
      <Button variant="primary" trailingIcon="plus" disabled={!online} onPress={create}>
        {t('发布任务')}
      </Button>
    </Card>
  )
}

function BoardColumn({ state, tasks, locked }: { state: string; tasks: BoardTask[]; locked: boolean }) {
  return (
    <section data-task-column={state} className="flex min-w-0 flex-col gap-2">
      <h2 className="flex items-baseline justify-between border-b border-line pb-1.5 text-[15px]">
        {TASK_STATE_LABELS[state] ?? state}
        <span className="font-mono text-xs text-muted">{tasks.length}</span>
      </h2>
      {tasks.map((task) => (
        <TaskCard key={task.id} task={task} locked={locked} />
      ))}
    </section>
  )
}

export function TasksPage() {
  const snapshot = useSnapshot()
  const [filter, setFilter] = useRoomForm<TaskFilter>('task-filter', 'all')
  const busy = isRoomBusy(snapshot)
  const visible = snapshot.tasks.filter((task) => matchesFilter(task, filter))
  // A state this version does not know still gets a column, so no task disappears.
  const states = new Set([...Object.keys(TASK_STATE_LABELS), ...visible.map((task) => task.state)])
  return (
    <PageFrame
      wide
      footer={busy ? <Hint>{t('研究或计划进行中，任务暂不可改。')}</Hint> : <TaskComposer />}
    >
      <Row className="justify-between">
        <Segmented label={t('筛选任务')} value={filter} options={filters()} onChange={setFilter} />
        {!visible.length && <Hint>{snapshot.tasks.length ? t('没有符合筛选的任务。') : t('还没有任务。')}</Hint>}
      </Row>
      <div className="grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr))]">
        {[...states].map((state) => (
          <BoardColumn
            key={state}
            state={state}
            tasks={visible.filter((task) => task.state === state)}
            locked={busy || !snapshot.online}
          />
        ))}
      </div>
    </PageFrame>
  )
}
