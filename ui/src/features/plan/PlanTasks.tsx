/** Tasks of a plan: the graph, then a card each. Cards are mounted in batches. */
import { useState } from 'react'
import { LoadMore, type RevealTarget, useProgressive, useReveal } from '../../components/Progressive'
import { TASK_BATCH } from '../../components/progressive-rules'
import { Row } from '../../components/ui'
import type { PlanTaskSpec } from '../../protocol/types'
import { engineText } from '../../state/errors'
import type { PlanView } from '../../state/room-views'
import { joinParts } from '../labels'
import { canDrop } from './plan-recovery'
import { TaskCard, isFinishedTask, taskCardId } from './TaskCard'
import { TaskGraphView } from './TaskGraphView'
import { WorkloadLine } from './WorkloadLine'
import { t } from '../../i18n'

/** Tasks that no longer count towards the total. */
const UNCOUNTED_STATES = new Set(['replaced', 'dropped'])

function ProgressSummary({ plan, tasks }: { plan: PlanView; tasks: PlanTaskSpec[] }) {
  if (!plan.progress.size) return null
  const states = tasks.map((task) => plan.progress.get(task.id)?.state ?? '')
  const countedCount = states.filter((state) => !UNCOUNTED_STATES.has(state)).length
  const finishedCount = states.filter((state) => state === 'integrated').length
  return (
    <span className="font-mono text-xs text-muted tabular-nums">
      {joinParts(t('已完成 {finishedCount} / {countedCount}', { finishedCount, countedCount }), engineText(plan.forecast))}
    </span>
  )
}

interface PlanTasksProps {
  plan: PlanView
  /** The task to go to, chosen in the graph or anywhere else on the page. */
  target: RevealTarget | null
  onShowTask(id: string): void
}

export function PlanTasks({ plan, target, onShowTask }: PlanTasksProps) {
  const tasks = plan.spec?.tasks ?? []
  const [chosenId, setChosenId] = useState<string | null>(null)
  // A task that finishes while the page is open stays as it is, so nothing moves below the reader.
  const [openTasks, setOpenTasks] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(tasks.map(({ id }) => [id, !isFinishedTask(plan.progress.get(id))])),
  )
  const [shownSeq, setShownSeq] = useState(0)
  const setOpen = (id: string, open: boolean) => setOpenTasks((last) => new Map(last).set(id, open))
  if (target && target.seq !== shownSeq) {
    setShownSeq(target.seq)
    setChosenId(target.id)
    setOpen(target.id, true)
  }
  // A revised plan may no longer have the task.
  const selectedId = tasks.some((task) => task.id === chosenId) ? chosenId : null
  // Tasks waiting for the user come first.
  const needsUser = (task: PlanTaskSpec) => plan.progress.get(task.id)?.awaitingDecision === true
  const ordered = [...tasks.filter(needsUser), ...tasks.filter((task) => !needsUser(task))]
  const targetIndex = target ? ordered.findIndex(({ id }) => id === target.id) : -1
  const { count, more } = useProgressive(ordered.length, TASK_BATCH, targetIndex + 1)
  useReveal(target, () => target && document.getElementById(taskCardId(target.id)), 'center')
  return (
    <section className="flex flex-col gap-3">
      <Row className="justify-between">
        <h3 className="text-[17px]">{t('任务 · {count}', { count: tasks.length })}</h3>
        <ProgressSummary plan={plan} tasks={tasks} />
      </Row>
      <WorkloadLine plan={plan} />
      <TaskGraphView plan={plan} selectedId={selectedId} onSelect={onShowTask} />
      {ordered.slice(0, count).map((task) => (
        <TaskCard
          key={task.id}
          task={task}
          progress={plan.progress.get(task.id)}
          canBeDropped={canDrop(plan, task.id)}
          isSelected={task.id === selectedId}
          isOpen={openTasks.get(task.id) ?? true}
          onOpenChange={(open) => setOpen(task.id, open)}
          onSelect={() => setChosenId(task.id === selectedId ? null : task.id)}
        />
      ))}
      <LoadMore more={more} />
    </section>
  )
}
