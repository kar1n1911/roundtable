/** Tasks of a plan: the graph, then a card each with boundaries, checks and decisions. */
import { useState } from 'react'
import { useSnapshot, useStudio } from '../../app/studio'
import { Icon } from '../../components/icons'
import { StepText } from '../../components/StepText'
import { FailureText } from '../../components/FailureText'
import { Badge, Button, Card, CodeBlock, Disclosure, Row } from '../../components/ui'
import type { PlanTaskSpec } from '../../protocol/types'
import { engineText } from '../../state/errors'
import type { PlanTaskProgress, PlanView } from '../../state/room-views'
import { joinParts } from '../labels'
import { isAutomatic } from '../automation/automation-controls'
import { taskStateLabel } from '../automation/automation-text'
import { IDLE_STATES } from './task-graph'
import { canDrop } from './plan-recovery'
import { TaskAttempts } from './TaskAttempts'
import { TaskGraphView, taskCardId } from './TaskGraphView'
import { WorkloadLine } from './WorkloadLine'
import { t } from '../../i18n'

const FINISHED_STATES = new Set(['integrated', 'approved', 'dropped'])
/** Tasks that no longer count towards the total. */
const UNCOUNTED_STATES = new Set(['replaced', 'dropped'])

function taskTone(state: string): 'warn' | 'neutral' | 'good' {
  if (state === 'blocked') return 'warn'
  return IDLE_STATES.has(state) ? 'neutral' : 'good'
}

interface FileChipsProps {
  label: string
  values: string[]
  emptyText: string
  icon: 'arrowRight' | 'pencil' | 'lock'
}

function Boundary({ label, values, emptyText, icon }: FileChipsProps) {
  return (
    <div className="flex items-baseline gap-3">
      <dt className="flex w-20 shrink-0 items-center gap-1 text-xs text-muted">
        <Icon name={icon} size={12} />
        {label}
      </dt>
      <dd className="flex min-w-0 flex-wrap gap-1">
        {values.map((value) => (
          <span key={value} className={`chip ${icon === 'pencil' ? 'bg-accent-tint text-accent' : ''}`}>
            {value}
          </span>
        ))}
        {!values.length && <span className="text-xs text-muted">{emptyText}</span>}
      </dd>
    </div>
  )
}

function TaskDetails({ task }: { task: PlanTaskSpec }) {
  return (
    <>
      <StepText source={task.acceptance} />
      <dl className="flex flex-col gap-1.5">
        <Boundary label={t('依赖')} values={task.deps} emptyText={t('无，可并行')} icon="arrowRight" />
        <Boundary label={t('写入')} values={task.files} emptyText={t('无')} icon="pencil" />
        <Boundary label={t('只读')} values={task.inputs} emptyText={t('无')} icon="lock" />
      </dl>
      {task.checks.length > 0 && (
        <Disclosure summary={t('自动检查 · {count} 项', { count: task.checks.length })}>
          {task.checks.map((check, index) => (
            <div key={index} className="flex flex-col gap-1.5">
              <Row>
                <Badge tone={check.expect === 'new' ? 'info' : 'neutral'}>{check.expect}</Badge>
                {check.name}
                <span className="text-xs text-muted">
                  {check.expect === 'keep' ? t('改动前后都要通过') : t('改动前必须失败')}
                </span>
              </Row>
              <CodeBlock>{check.script}</CodeBlock>
            </div>
          ))}
        </Disclosure>
      )}
    </>
  )
}

/** How to go on is chosen once at the top of the page. Here a task can only be given up. */
function DropTask({ task }: { task: PlanTaskSpec }) {
  const studio = useStudio()
  const { controller, confirm } = studio
  const { room, online } = useSnapshot()
  const askToDrop = () =>
    confirm({
      message: t('确认放弃任务 {id}？其余任务会继续执行。', { id: task.id }),
      confirmLabel: t('放弃'),
      tone: 'danger',
      onConfirm: () =>
        controller.execute({
          domain: 'plan',
          // Without `auto` the remaining tasks would lose the authorization they had.
          payload: { action: 'decide_blocked_task', room, task_id: task.id, choice: 'drop', auto: isAutomatic(studio) },
        }),
    })
  return (
    <Row>
      <Button variant="danger" disabled={!online} onPress={askToDrop}>
        {t('放弃该任务')}
      </Button>
    </Row>
  )
}

interface TaskCardProps {
  task: PlanTaskSpec
  progress?: PlanTaskProgress
  canBeDropped: boolean
  isSelected: boolean
  onSelect: () => void
}

function TaskCard({ task, progress, canBeDropped, isSelected, onSelect }: TaskCardProps) {
  const isFinished = progress !== undefined && FINISHED_STATES.has(progress.state)
  const people = progress?.worker
    ? [progress.worker, progress.reviewer].filter(Boolean).join(' → ')
    : task.owner
  return (
    <Card
      id={taskCardId(task.id)}
      attention={progress?.awaitingDecision}
      className={`flex flex-col gap-3 ${isSelected ? 'ring-2 ring-accent' : ''}`}
    >
      <Row>
        <h4 className="min-w-0 flex-1 font-medium">
          <button
            type="button"
            aria-pressed={isSelected}
            title={t('在依赖图中标出')}
            className="flex w-full items-baseline gap-2 text-left"
            onClick={onSelect}
          >
            <code className={`shrink-0 text-xs ${isSelected ? 'text-accent' : 'text-muted'}`}>{task.id}</code>
            <span className="min-w-0 break-words">{task.title}</span>
          </button>
        </h4>
        {people && <span className="text-xs text-muted">{people}</span>}
        {progress?.state && (
          <Badge tone={taskTone(progress.state)}>
            {taskStateLabel(progress)}
          </Badge>
        )}
      </Row>
      {progress?.error && <FailureText text={progress.error} />}
      {progress?.awaitingDecision && progress.decisionQuestion.trim() && <StepText source={progress.decisionQuestion} />}
      {isFinished ? (
        <Disclosure summary={t('查看要求')}>
          <TaskDetails task={task} />
        </Disclosure>
      ) : (
        <TaskDetails task={task} />
      )}
      {progress?.feedback && !isFinished && (
        <Disclosure summary={t('最近反馈')}>
          <CodeBlock>{progress.feedback}</CodeBlock>
        </Disclosure>
      )}
      {progress && <TaskAttempts progress={progress} />}
      {canBeDropped && <DropTask task={task} />}
    </Card>
  )
}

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

export function PlanTasks({ plan }: { plan: PlanView }) {
  const tasks = plan.spec?.tasks ?? []
  const [chosenId, setChosenId] = useState<string | null>(null)
  // A revised plan may no longer have the task.
  const selectedId = tasks.some((task) => task.id === chosenId) ? chosenId : null
  // Tasks waiting for the user come first.
  const needsUser = (task: PlanTaskSpec) => plan.progress.get(task.id)?.awaitingDecision === true
  const ordered = [...tasks.filter(needsUser), ...tasks.filter((task) => !needsUser(task))]
  return (
    <section className="flex flex-col gap-3">
      <Row className="justify-between">
        <h3 className="text-[17px]">{t('任务 · {count}', { count: tasks.length })}</h3>
        <ProgressSummary plan={plan} tasks={tasks} />
      </Row>
      <WorkloadLine plan={plan} />
      <TaskGraphView plan={plan} selectedId={selectedId} onSelect={setChosenId} />
      {ordered.map((task) => (
        <TaskCard
          key={task.id}
          task={task}
          progress={plan.progress.get(task.id)}
          canBeDropped={canDrop(plan, task.id)}
          isSelected={task.id === selectedId}
          onSelect={() => setChosenId(task.id === selectedId ? null : task.id)}
        />
      ))}
    </section>
  )
}
