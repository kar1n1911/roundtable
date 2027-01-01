/** Tasks of a plan: the graph, then a card each with boundaries, checks and decisions. */
import { useState } from 'react'
import { useSnapshot, useStudio } from '../../app/studio'
import { Icon } from '../../components/icons'
import { StepText } from '../../components/StepText'
import { Badge, Button, Card, CodeBlock, Disclosure, Row, Warning } from '../../components/ui'
import type { PlanTaskDecision, PlanTaskSpec } from '../../protocol/types'
import { engineText } from '../../state/errors'
import type { PlanTaskProgress, PlanView } from '../../state/room-views'
import { PLAN_STATE_LABELS, joinParts } from '../labels'
import { TaskGraphView, taskCardId } from './TaskGraphView'
import { t } from '../../i18n'

const FINISHED_STATES = new Set(['integrated', 'approved', 'dropped'])
/** Tasks that no longer count towards the total. */
const UNCOUNTED_STATES = new Set(['replaced', 'dropped'])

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

function Decision({ task, progress }: { task: PlanTaskSpec; progress: PlanTaskProgress }) {
  const { controller, confirm } = useStudio()
  const { room } = useSnapshot()
  const decide = (choice: PlanTaskDecision) =>
    controller.execute({
      domain: 'plan',
      payload: { action: 'decide_blocked_task', room, task_id: task.id, choice },
    })
  const askToDrop = () =>
    confirm({
      message: t('确认放弃任务 {id}？其余任务会继续执行。', { id: task.id }),
      confirmLabel: t('放弃'),
      tone: 'danger',
      onConfirm: () => decide('drop'),
    })
  return (
    <div className="flex flex-col gap-2 rounded-card bg-warn-tint p-3">
      <StepText source={progress.decisionQuestion.trim() || t('需要你决定是否重试该任务。')} />
      <Row>
        <Button variant="primary" icon="refresh" onPress={() => decide('retry')}>
          {t('再试一次')}
        </Button>
        <Button variant="danger" onPress={askToDrop}>
          {t('放弃该任务')}
        </Button>
      </Row>
    </div>
  )
}

interface TaskCardProps {
  task: PlanTaskSpec
  progress?: PlanTaskProgress
  isSelected: boolean
  onSelect: () => void
}

function TaskCard({ task, progress, isSelected, onSelect }: TaskCardProps) {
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
          <Badge tone={progress.state === 'blocked' ? 'warn' : 'good'}>
            {PLAN_STATE_LABELS[progress.state] ?? progress.state}
          </Badge>
        )}
      </Row>
      {progress?.awaitingDecision && <Decision task={task} progress={progress} />}
      {progress?.error && <Warning>{engineText(progress.error)}</Warning>}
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
      <TaskGraphView plan={plan} selectedId={selectedId} onSelect={setChosenId} />
      {ordered.map((task) => (
        <TaskCard
          key={task.id}
          task={task}
          progress={plan.progress.get(task.id)}
          isSelected={task.id === selectedId}
          onSelect={() => setChosenId(task.id === selectedId ? null : task.id)}
        />
      ))}
    </section>
  )
}
