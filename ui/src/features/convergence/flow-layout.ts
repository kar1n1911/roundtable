/** Places the steps of a run in columns and routes the edges between them. No drawing here. */
import { companyKey, companyOf } from './run-view'
import type { SelectionKind } from './run-view'
import type { RunSnapshot, WorkItem } from '../../protocol/types'

export type StepState = 'waiting' | 'active' | 'done' | 'failed'
export interface FlowNode {
  id: string
  kind: SelectionKind
  name: string
  column: number
  x: number
  y: number
  state: StepState
}
export interface FlowEdge {
  id: string
  path: string
  company: string
  state: StepState
  kind: 'flow' | 'consult'
}
export interface FlowLayout {
  width: number
  nodeWidth: number
  height: number
  columns: number
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export const NODE_HEIGHT = 100
/** Six columns fit beside both side panels of a 1440px window. Wider windows get wider nodes. */
const NODE_WIDTH = { min: 118, max: 180 }
const ROW_GAP = 20
const MIN_GAP = 22
const PASS_HEIGHT = 14
/** Questions leave a node below its result edge and run beside it, never behind a node. */
const CONSULT_PORT = 24
const CONSULT_SHIFT = 8
const TOP = 6

type Slot = Omit<FlowNode, 'x' | 'y'> & { height: number; hidden?: boolean; order: number }

/** The layer of an item is one more than the deepest of its dependencies. */
export function workLayers(items: WorkItem[]): Map<string, number> {
  const byName = new Map(items.map((item) => [item.meta.name, item]))
  const layers = new Map<string, number>()
  const visit = (name: string, path: Set<string>): number => {
    const known = layers.get(name)
    if (known !== undefined) return known
    // A cycle is invalid input. Cutting it keeps the page alive so the plan can be inspected.
    if (path.has(name)) return -1
    const deps = byName.get(name)!.spec.deps.filter((dep) => byName.has(dep))
    const layer = 1 + Math.max(-1, ...deps.map((dep) => visit(dep, new Set([...path, name]))))
    layers.set(name, layer)
    return layer
  }
  items.forEach((item) => visit(item.meta.name, new Set()))
  return layers
}

const proposalState = { Pending: 'waiting', Running: 'active', Submitted: 'done', Failed: 'failed' } as const

function buildSlots(run: RunSnapshot, layers: Map<string, number>) {
  const { charter, proposals, rfc, workItems, delivery } = run
  // A run that failed, was cancelled or waits leaves its last step in a phase that sounds active.
  const halted: StepState = run.waiting ? 'waiting' : 'failed'
  const settle = (state: StepState): StepState => (state === 'active' && !run.running ? halted : state)
  const last = Math.max(0, ...layers.values())
  const slot = (kind: SelectionKind, name: string, column: number, state: StepState): Slot => ({ id: `${kind}/${name}`, kind, name, column, state: settle(state), height: NODE_HEIGHT, order: 0 })
  const rfcState: StepState = rfc.status.phase === 'Ratified' ? 'done' : rfc.status.phase === 'WaitingProposals' ? 'waiting' : 'active'
  const itemState = (item: WorkItem): StepState => (item.status.phase === 'Integrated' ? 'done' : item.status.phase === 'Open' ? 'waiting' : 'active')
  const deliveryState: StepState = delivery.status.phase === 'Completed' ? 'done' : delivery.status.phase === 'Unifying' ? 'active' : 'waiting'
  const charterState: StepState = charter.status.phase === 'Idle' ? 'waiting' : charter.status.phase === 'Failed' ? 'failed' : 'done'
  return {
    charter: slot('Charter', charter.meta.name, 0, charterState),
    proposals: proposals.map((item) => slot('Proposal', item.meta.name, 1, proposalState[item.status.phase] ?? 'waiting')),
    rfc: slot('Rfc', rfc.meta.name, 2, rfcState),
    items: workItems.map((item) => slot('WorkItem', item.meta.name, 3 + layers.get(item.meta.name)!, itemState(item))),
    delivery: slot('Delivery', delivery.meta.name, 4 + last, deliveryState),
  }
}

/** Red marks an input that is missing, not one that arrived before the run stopped. */
function edgeState(from: Slot, to: Slot): StepState {
  if (to.state === 'waiting') return 'waiting'
  if (from.state === 'failed' && from.kind !== 'Charter') return 'failed'
  return to.state === 'active' ? 'active' : 'done'
}

interface Link { from: Slot; to: Slot; via: Slot[]; company: string; state: StepState }

export function layoutFlow(run: RunSnapshot, available: number): FlowLayout {
  const layers = workLayers(run.workItems)
  const steps = buildSlots(run, layers)
  const columns = steps.delivery.column + 1
  const slots: Slot[] = [steps.charter, ...steps.proposals, steps.rfc, ...steps.items, steps.delivery]
  const links: Link[] = []

  /** An edge that skips columns gets a small free slot in each, so it never runs behind a node. */
  const connect = (from: Slot, to: Slot, company: string) => {
    const via: Slot[] = []
    for (let column = from.column + 1; column < to.column; column++) via.push({ ...from, id: `${from.id}>${to.id}@${column}`, column, height: PASS_HEIGHT, hidden: true })
    slots.push(...via)
    links.push({ from, to, via, company, state: edgeState(from, to) })
  }
  run.proposals.forEach((proposal, index) => {
    connect(steps.charter, steps.proposals[index], 'none')
    connect(steps.proposals[index], steps.rfc, companyKey(proposal.spec.company))
  })
  if (!run.proposals.length) connect(steps.charter, steps.rfc, 'none')
  const itemSlot = new Map(steps.items.map((item) => [item.name, item]))
  const needed = new Set(run.workItems.flatMap((item) => item.spec.deps))
  for (const item of run.workItems) {
    const target = itemSlot.get(item.meta.name)!
    const deps = item.spec.deps.flatMap((dep) => itemSlot.get(dep) ?? []).filter((dep) => dep.column < target.column)
    if (!deps.length) connect(steps.rfc, target, 'none')
    for (const dep of deps) connect(dep, target, companyKey(companyOf(run, run.workItems.find((other) => other.meta.name === dep.name)!.status.claimedBy)))
    if (!needed.has(item.meta.name)) connect(target, steps.delivery, companyKey(companyOf(run, item.status.claimedBy)))
  }
  if (!run.workItems.length) connect(steps.rfc, steps.delivery, 'none')

  // Each column is sorted by the average place of its predecessors, which removes most crossings.
  const before = new Map<string, Slot[]>()
  for (const { from, to, via } of links) [from, ...via, to].reduce((left, right) => (before.set(right.id, [...(before.get(right.id) ?? []), left]), right))
  const heights: number[] = []
  const center = new Map<string, number>()
  const byColumn = Array.from({ length: columns }, (_, column) => slots.filter((slot) => slot.column === column))
  for (const column of byColumn) {
    for (const slot of column) {
      const sources = before.get(slot.id) ?? []
      slot.order = sources.reduce((sum, source) => sum + (center.get(source.id) ?? 0), 0) / (sources.length || 1)
    }
    column.sort((left, right) => left.order - right.order)
    const height = column.reduce((sum, slot) => sum + slot.height + ROW_GAP, -ROW_GAP)
    heights.push(height)
    let y = -height / 2
    for (const slot of column) {
      center.set(slot.id, y + slot.height / 2)
      y += slot.height + ROW_GAP
    }
  }

  const height = Math.max(...heights) + TOP * 2
  const share = Math.floor(available / columns) - 2 * MIN_GAP
  const nodeWidth = Math.min(NODE_WIDTH.max, Math.max(NODE_WIDTH.min, share))
  const gap = Math.max(MIN_GAP, (available - columns * nodeWidth) / (columns - 1))
  const left = (slot: Slot) => slot.column * (nodeWidth + gap)
  const middle = (slot: Slot) => height / 2 + center.get(slot.id)!
  const curve = (x1: number, y1: number, x2: number, y2: number) => `C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`
  const route = ({ from, to, via }: Pick<Link, 'from' | 'to' | 'via'>, port = 0, shift = 0) => {
    let x = left(from) + nodeWidth
    let y = middle(from) + port
    let path = `M${x} ${y}`
    for (const pass of via) {
      path += curve(x, y, left(pass), middle(pass) + shift) + `H${left(pass) + nodeWidth}`
      x = left(pass) + nodeWidth
      y = middle(pass) + shift
    }
    return path + curve(x, y, left(to), middle(to) + port)
  }
  const edges: FlowEdge[] = links.map((link) => ({ id: `${link.from.id}>${link.to.id}`, path: route(link), company: link.company, state: link.state, kind: 'flow' }))
  for (const item of run.workItems)
    for (const [index, consult] of item.status.consults.entries()) {
      const from = itemSlot.get(item.meta.name)!
      const to = itemSlot.get(consult.toWorkItem)
      if (!to || to === from) continue
      const [first, second] = to.column <= from.column ? [to, from] : [from, to]
      const link = links.find((candidate) => candidate.from === first && candidate.to === second)
      const path = first.column === second.column ? sidePath(left(to) + nodeWidth, middle(from), middle(to)) : route(link ?? { from: first, to: second, via: [] }, CONSULT_PORT, CONSULT_SHIFT)
      edges.push({ id: `${from.id}?${index}`, path, company: companyKey(companyOf(run, consult.fromPeer)), state: 'done', kind: 'consult' })
    }
  const nodes = slots.filter((slot) => !slot.hidden).map((slot) => ({ id: slot.id, kind: slot.kind, name: slot.name, column: slot.column, state: slot.state, x: left(slot), y: middle(slot) - NODE_HEIGHT / 2 }))
  return { nodeWidth, width: columns * nodeWidth + (columns - 1) * gap, height, columns, nodes, edges }
}

/** Two items in one column are joined by a short curve beside them. */
function sidePath(right: number, y1: number, y2: number): string {
  const [upper, lower] = y1 < y2 ? [y1, y2] : [y2, y1]
  return `M${right} ${upper + CONSULT_PORT}C${right + 28} ${upper + CONSULT_PORT} ${right + 28} ${lower - CONSULT_PORT} ${right} ${lower - CONSULT_PORT}`
}
