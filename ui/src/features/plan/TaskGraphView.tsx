/** The plan as a graph. Choosing a node scrolls to the task's card. */
import { useMemo } from 'react'
import type { PlanView } from '../../state/room-views'
import { PLAN_STATE_LABELS } from '../labels'
import { NODE_HEIGHT, NODE_WIDTH, layoutTasks } from './task-graph'
import { t } from '../../i18n'

export function taskCardId(taskId: string): string {
  return `plan-task-${taskId}`
}

function stateColor(state: string | undefined): string {
  if (state === 'integrated' || state === 'approved') return 'bg-good'
  if (state === 'blocked') return 'bg-warn'
  if (!state || state === 'dropped' || state === 'replaced') return 'bg-line'
  return 'bg-accent pulse'
}

export function TaskGraphView({ plan }: { plan: PlanView }) {
  const tasks = plan.spec?.tasks
  const graph = useMemo(() => layoutTasks(tasks ?? []), [tasks])
  if (!tasks?.length) return null
  return (
    <div className="overflow-x-auto pb-1" role="group" aria-label={t('任务依赖图')}>
      <div className="relative" style={{ width: graph.width, height: graph.height }}>
        <svg width={graph.width} height={graph.height} className="absolute inset-0" aria-hidden="true">
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="1" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M0 0 8 4 0 8z" className="graph-arrow" />
            </marker>
          </defs>
          {graph.edges.map((edge) => (
            <path key={edge.id} d={edge.path} className="graph-edge" markerEnd="url(#arrow)" />
          ))}
        </svg>
        {graph.nodes.map(({ task, x, y }) => {
          const state = plan.progress.get(task.id)?.state
          return (
            <button
              key={task.id}
              type="button"
              title={task.title}
              className="graph-node absolute flex flex-col justify-center gap-0.5 rounded-card border border-line bg-surface px-3 text-left hover:border-accent"
              style={{ left: x, top: y, width: NODE_WIDTH, height: NODE_HEIGHT }}
              onClick={() =>
                document.getElementById(taskCardId(task.id))?.scrollIntoView({ block: 'center' })
              }
            >
              <span className="flex w-full items-center gap-1.5 font-mono text-[11px] text-muted">
                <span className={`size-1.5 rounded-full ${stateColor(state)}`} />
                <span className="truncate">{task.id}</span>
                {state && <span className="ml-auto shrink-0">{PLAN_STATE_LABELS[state] ?? state}</span>}
              </span>
              <span className="w-full truncate">{task.title}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
