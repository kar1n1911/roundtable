/** Batches of a long list. Mounted items stay mounted, so selections, focus and open parts survive. */
import type { SplitRow } from './split-diff'
import type { DiffLine } from './diff-parser'

export interface BatchRule {
  first: number
  step: number
  /** Loads by itself up to this many items. Each click on the button adds as many again. */
  auto?: number
}

export const TASK_BATCH: BatchRule = { first: 6, step: 6 }
export const BLOCK_BATCH: BatchRule = { first: 40, step: 40 }

/** Rows of a diff come in groups: three at first, and by themselves up to 2000 rows. */
export const ROWS_PER_GROUP = 80
export const ROW_GROUP_BATCH: BatchRule = { first: 3, step: 2, auto: 25 }

export function nextCount(count: number, total: number, { step }: BatchRule): number {
  return Math.min(total, count + step)
}

/** How many items have to be mounted, in whole batches, so that the first `needed` ones are. */
export function countFor(needed: number, total: number, { first, step }: BatchRule): number {
  const batches = Math.max(0, Math.ceil((needed - first) / step))
  return Math.min(total, first + batches * step)
}

export function chunk<Item>(items: Item[], size: number): Item[][] {
  const groups: Item[][] = []
  for (let start = 0; start < items.length; start += size) groups.push(items.slice(start, start + size))
  return groups
}

/** Rows are paired before they are grouped, so a change never loses its other side. */
export const groupRows = <Row extends SplitRow | DiffLine>(rows: Row[]): Row[][] => chunk(rows, ROWS_PER_GROUP)

const OPEN_FILE_LINES = 400

/** The one file that starts open: the first of a readable length, or else the first. */
export function firstOpenFile(files: { path: string; lines: unknown[] }[]): string | undefined {
  return (files.find(({ lines }) => lines.length <= OPEN_FILE_LINES) ?? files[0])?.path
}
