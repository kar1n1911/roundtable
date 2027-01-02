/** The plan as a graph. Choosing a node marks its dependencies and scrolls to the task's card. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PlanView } from '../../state/room-views'
import { taskStateLabel } from '../automation/automation-text'
import { IDLE_STATES, NODE_HEIGHT, NODE_WIDTH, layoutTasks, type GraphEdge } from './task-graph'
import { t } from '../../i18n'

export function taskCardId(taskId: string): string {
  return `plan-task-${taskId}`
}

function stateColor(state: string | undefined): string {
  if (state === 'integrated' || state === 'approved') return 'bg-good'
  if (state === 'blocked') return 'bg-warn'
  if (!state || IDLE_STATES.has(state)) return 'bg-line'
  return 'bg-accent pulse'
}

interface TaskGraphProps {
  plan: PlanView
  selectedId: string | null
  onSelect: (taskId: string) => void
}

export function TaskGraphView({ plan, selectedId, onSelect }: TaskGraphProps) {
  const tasks = plan.spec?.tasks
  const graph = useMemo(() => layoutTasks(tasks ?? []), [tasks])
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const selectedNode = useRef<HTMLButtonElement>(null)
  const activeId = hoveredId ?? selectedId
  const isActive = (edge: GraphEdge) => edge.from === activeId || edge.to === activeId

  useEffect(() => {
    // Only sideways: the page itself scrolls to the card.
    const node = selectedNode.current
    const view = node?.closest('.overflow-x-auto')
    if (!node || !view) return
    const hidden = node.offsetLeft < view.scrollLeft || node.offsetLeft + NODE_WIDTH > view.scrollLeft + view.clientWidth
    if (hidden) view.scrollTo({ left: node.offsetLeft - (view.clientWidth - NODE_WIDTH) / 2, behavior: 'smooth' })
  }, [selectedId])

  if (!tasks?.length) return null
  return (
    <div className="overflow-x-auto pb-1" role="group" aria-label={t('任务依赖图')}>
      <div className="relative" style={{ width: graph.width, height: graph.height }}>
        <svg width={graph.width} height={graph.height} className="absolute inset-0" aria-hidden="true">
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="1" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M0 0 8 4 0 8z" className="graph-arrow" />
            </marker>
            <marker id="arrow-active" viewBox="0 0 8 8" refX="1" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M0 0 8 4 0 8z" className="graph-arrow-active" />
            </marker>
          </defs>
          {/* The highlighted curves lie on top. */}
          {[...graph.edges.filter((edge) => !isActive(edge)), ...graph.edges.filter(isActive)].map((edge) => (
            <path
              key={edge.id}
              d={edge.path}
              className={isActive(edge) ? 'graph-edge graph-edge-active' : 'graph-edge'}
              markerEnd={isActive(edge) ? 'url(#arrow-active)' : 'url(#arrow)'}
            />
          ))}
        </svg>
        {graph.nodes.map(({ task, x, y }) => {
          const progress = plan.progress.get(task.id)
          const state = progress?.state
          const isSelected = task.id === selectedId
          return (
            <button
              key={task.id}
              ref={isSelected ? selectedNode : undefined}
              type="button"
              aria-pressed={isSelected}
              title={task.title}
              className={`graph-node absolute flex flex-col justify-center gap-0.5 rounded-card border px-3 text-left hover:border-accent ${
                isSelected ? 'border-accent bg-accent-tint ring-1 ring-accent' : 'border-line bg-surface'
              }`}
              style={{ left: x, top: y, width: NODE_WIDTH, height: NODE_HEIGHT }}
              onPointerEnter={() => setHoveredId(task.id)}
              onPointerLeave={() => setHoveredId((current) => (current === task.id ? null : current))}
              onClick={() => {
                onSelect(task.id)
                document.getElementById(taskCardId(task.id))?.scrollIntoView({ block: 'center' })
              }}
            >
              <span className="flex w-full items-center gap-1.5 font-mono text-[11px] text-muted">
                <span className={`size-1.5 rounded-full ${stateColor(state)}`} />
                <span className="truncate">{task.id}</span>
                {progress && state && <span className="ml-auto shrink-0">{taskStateLabel(progress)}</span>}
              </span>
              <span className="w-full truncate">{task.title}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
