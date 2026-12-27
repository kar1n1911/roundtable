/** Pairs removed and added lines for the side-by-side view. */
import type { DiffLine } from './diff-parser'

/** A pair is either one line across both sides, or up to one line per side. */
export type SplitRow =
  | { kind: 'full'; line: DiffLine }
  | { kind: 'pair'; left: DiffLine | null; right: DiffLine | null }

export function splitLines(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  let removed: DiffLine[] = []
  let added: DiffLine[] = []
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index += 1) {
      rows.push({ kind: 'pair', left: removed[index] ?? null, right: added[index] ?? null })
    }
    removed = []
    added = []
  }
  for (const line of lines) {
    if (line.kind === 'removed') {
      // A removal after additions starts a new change.
      if (added.length) flush()
      removed.push(line)
    } else if (line.kind === 'added') {
      added.push(line)
    } else {
      flush()
      const isContext = line.kind === 'context'
      rows.push(isContext ? { kind: 'pair', left: line, right: line } : { kind: 'full', line })
    }
  }
  flush()
  return rows
}
