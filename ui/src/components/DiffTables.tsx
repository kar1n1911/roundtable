/** The two layouts of one file's changes. Rows are mounted in groups. */
import { type ReactNode, memo, useMemo } from 'react'
import { LoadMoreRow, useProgressive } from './Progressive'
import type { DiffLine } from './diff-parser'
import { ROW_GROUP_BATCH, groupRows } from './progressive-rules'
import { type SplitRow, splitLines } from './split-diff'

const LINE_MARKERS: Record<DiffLine['kind'], string> = {
  added: '+ ',
  removed: '− ',
  context: '  ',
  hunk: '',
  meta: '',
}

function lineClass(line: DiffLine | null): string {
  return line ? `diff-${line.kind}` : 'diff-empty'
}

const UnifiedGroup = memo(function UnifiedGroup({ rows }: { rows: DiffLine[] }) {
  return (
    <tbody>
      {rows.map((line, index) => (
        <tr key={index} className={lineClass(line)}>
          <td className="diff-number">{line.oldNumber}</td>
          <td className="diff-number">{line.newNumber}</td>
          <td>{LINE_MARKERS[line.kind] + line.text}</td>
        </tr>
      ))}
    </tbody>
  )
})

function SplitSide({ line, lineNumber }: { line: DiffLine | null; lineNumber?: number | null }) {
  return (
    <>
      <td className={`diff-number ${lineClass(line)}`}>{lineNumber}</td>
      <td className={lineClass(line)}>{line && LINE_MARKERS[line.kind] + line.text}</td>
    </>
  )
}

const SplitGroup = memo(function SplitGroup({ rows }: { rows: SplitRow[] }) {
  return (
    <tbody>
      {rows.map((row, index) =>
        row.kind === 'full' ? (
          <tr key={index} className={lineClass(row.line)}>
            <td colSpan={4}>{row.line.text}</td>
          </tr>
        ) : (
          <tr key={index}>
            <SplitSide line={row.left} lineNumber={row.left?.oldNumber} />
            <SplitSide line={row.right} lineNumber={row.right?.newNumber} />
          </tr>
        ),
      )}
    </tbody>
  )
})

interface DiffTableProps<Row> {
  layout: 'split' | 'unified'
  groups: Row[][]
  columns: number
  head?: ReactNode
  group(rows: Row[], index: number): ReactNode
}

function DiffTable<Row>({ layout, groups, columns, head, group }: DiffTableProps<Row>) {
  const { count, more } = useProgressive(groups.length, ROW_GROUP_BATCH)
  const remaining = groups.slice(count).reduce((sum, rows) => sum + rows.length, 0)
  return (
    <div className={`diff diff-${layout}`}>
      <table>
        {head}
        {groups.slice(0, count).map(group)}
        <LoadMoreRow more={more} remaining={remaining} columns={columns} />
      </table>
    </div>
  )
}

export function UnifiedDiff({ lines }: { lines: DiffLine[] }) {
  const groups = useMemo(() => groupRows(lines), [lines])
  return (
    <DiffTable
      layout="unified"
      groups={groups}
      columns={3}
      group={(rows, index) => <UnifiedGroup key={index} rows={rows} />}
    />
  )
}

export function SplitDiff({ lines }: { lines: DiffLine[] }) {
  const groups = useMemo(() => groupRows(splitLines(lines)), [lines])
  return (
    <DiffTable
      layout="split"
      groups={groups}
      columns={4}
      head={
        <colgroup>
          <col className="w-[46px]" />
          <col />
          <col className="w-[46px]" />
          <col />
        </colgroup>
      }
      group={(rows, index) => <SplitGroup key={index} rows={rows} />}
    />
  )
}
