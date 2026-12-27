/** The two layouts of one file's changes. */
import type { DiffLine } from './diff-parser'
import { splitLines } from './split-diff'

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

export function UnifiedDiff({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="diff diff-unified">
      <table>
        <tbody>
          {lines.map((line, index) => (
            <tr key={index} className={lineClass(line)}>
              <td className="diff-number">{line.oldNumber}</td>
              <td className="diff-number">{line.newNumber}</td>
              <td>{LINE_MARKERS[line.kind] + line.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SplitSide({ line, lineNumber }: { line: DiffLine | null; lineNumber?: number | null }) {
  return (
    <>
      <td className={`diff-number ${lineClass(line)}`}>{lineNumber}</td>
      <td className={lineClass(line)}>{line && LINE_MARKERS[line.kind] + line.text}</td>
    </>
  )
}

export function SplitDiff({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="diff diff-split">
      <table>
        <colgroup>
          <col className="w-[46px]" />
          <col />
          <col className="w-[46px]" />
          <col />
        </colgroup>
        <tbody>
          {splitLines(lines).map((row, index) =>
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
      </table>
    </div>
  )
}
