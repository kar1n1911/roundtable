/** Places plan tasks in columns, so every arrow points from a dependency to the right. */
import type { PlanTaskSpec } from '../../protocol/types'

/** Nobody works on a task in one of these states. */
export const IDLE_STATES: ReadonlySet<string> = new Set([
  'pending',
  'waiting',
  'waiting_dependency',
  'interrupted',
  'dropped',
  'replaced',
])

export const NODE_WIDTH = 196
export const NODE_HEIGHT = 56
const COLUMN_GAP = 56
const ROW_GAP = 14

export interface GraphNode {
  task: PlanTaskSpec
  x: number
  y: number
}

export interface GraphEdge {
  id: string
  from: string
  to: string
  path: string
}

export interface TaskGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  width: number
  height: number
}

/** Longest chain of dependencies before each task. */
function taskDepths(tasks: PlanTaskSpec[]): Map<string, number> {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const depths = new Map<string, number>()
  const visiting = new Set<string>()
  const depthOf = (id: string): number => {
    const known = depths.get(id)
    if (known !== undefined) return known
    const task = byId.get(id)
    // The engine refuses cycles; the guard only keeps bad data from hanging the page.
    if (!task || visiting.has(id)) return -1
    visiting.add(id)
    const depth = Math.max(-1, ...task.deps.map(depthOf)) + 1
    visiting.delete(id)
    depths.set(id, depth)
    return depth
  }
  for (const task of tasks) depthOf(task.id)
  return depths
}

function edgePath(from: GraphNode, to: GraphNode): string {
  const startX = from.x + NODE_WIDTH
  const startY = from.y + NODE_HEIGHT / 2
  const endX = to.x - 7
  const endY = to.y + NODE_HEIGHT / 2
  const bend = Math.min(COLUMN_GAP / 2, (endX - startX) / 2)
  return `M${startX} ${startY} C${startX + bend} ${startY} ${endX - bend} ${endY} ${endX} ${endY}`
}

export function layoutTasks(tasks: PlanTaskSpec[]): TaskGraph {
  const depths = taskDepths(tasks)
  const columnSizes = new Map<number, number>()
  const nodes = tasks.map((task) => {
    const column = depths.get(task.id) ?? 0
    const row = columnSizes.get(column) ?? 0
    columnSizes.set(column, row + 1)
    return { task, x: column * (NODE_WIDTH + COLUMN_GAP), y: row * (NODE_HEIGHT + ROW_GAP) }
  })
  const byId = new Map(nodes.map((node) => [node.task.id, node]))
  const edges = nodes.flatMap((node) =>
    node.task.deps.flatMap((id) => {
      const source = byId.get(id)
      return source ? [{ id: `${id}>${node.task.id}`, from: id, to: node.task.id, path: edgePath(source, node) }] : []
    }),
  )
  const columnCount = Math.max(1, columnSizes.size)
  const rowCount = Math.max(1, ...columnSizes.values())
  return {
    nodes,
    edges,
    width: columnCount * (NODE_WIDTH + COLUMN_GAP) - COLUMN_GAP,
    height: rowCount * (NODE_HEIGHT + ROW_GAP) - ROW_GAP,
  }
}
