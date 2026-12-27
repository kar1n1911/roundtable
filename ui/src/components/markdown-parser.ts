/**
 * Splits a small Markdown subset into blocks: headings, lists, quotes, tables, code and
 * display math. Anything outside the subset, raw HTML included, stays plain text.
 */
export type MarkdownBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph' | 'quote' | 'code'; text: string }
  | { kind: 'math'; tex: string; source: string }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'rule' }

const CODE_FENCE = /^\s*```/
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+(.+)$/
const HEADING = /^(#{1,6})\s+(.+)$/
const HORIZONTAL_RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/
const TABLE_SEPARATOR_CELL = /^:?-{3,}:?$/
const MATH_FENCES: Record<string, string> = { '$$': '$$', '\\[': '\\]' }

/** A block and the index of the first line after it. */
type ParsedBlock = [block: MarkdownBlock, nextIndex: number]

function splitTableRow(line: string): string[] {
  const withoutEdges = line.trim().replace(/^\||\|$/g, '')
  return withoutEdges.split('|').map((cell) => cell.trim())
}

function readCode(lines: string[], start: number): ParsedBlock {
  let end = start + 1
  while (end < lines.length && !CODE_FENCE.test(lines[end])) end += 1
  return [{ kind: 'code', text: lines.slice(start + 1, end).join('\n') }, end + 1]
}

/** Display math whose delimiters stand on lines of their own. */
function readMath(lines: string[], start: number): ParsedBlock | null {
  const closing = MATH_FENCES[lines[start].trim()]
  if (!closing) return null
  const end = lines.findIndex((line, index) => index > start && line.trim() === closing)
  if (end < 0) return null
  const tex = lines.slice(start + 1, end).join('\n').trim()
  return [{ kind: 'math', tex, source: lines.slice(start, end + 1).join('\n') }, end + 1]
}

function readTable(lines: string[], start: number): ParsedBlock | null {
  const separator = lines[start + 1]
  if (!lines[start].includes('|') || !separator?.includes('|')) return null
  if (!splitTableRow(separator).every((cell) => TABLE_SEPARATOR_CELL.test(cell))) return null
  let end = start + 2
  while (lines[end]?.includes('|')) end += 1
  const rows = lines.slice(start + 2, end).map(splitTableRow)
  return [{ kind: 'table', header: splitTableRow(lines[start]), rows }, end]
}

function readList(lines: string[], start: number): ParsedBlock | null {
  const first = LIST_ITEM.exec(lines[start])
  if (!first) return null
  const isOrdered = (marker: string) => /\d/.test(marker)
  const ordered = isOrdered(first[1])
  const items: string[] = []
  let index = start
  while (index < lines.length) {
    const item = LIST_ITEM.exec(lines[index])
    if (!item || isOrdered(item[1]) !== ordered) break
    items.push(item[2])
    index += 1
  }
  const firstNumber = ordered ? Number.parseInt(first[1], 10) : 1
  return [{ kind: 'list', ordered, start: firstNumber, items }, index]
}

function readLine(line: string): MarkdownBlock {
  if (HORIZONTAL_RULE.test(line)) return { kind: 'rule' }
  const heading = HEADING.exec(line)
  if (heading) return { kind: 'heading', level: heading[1].length, text: heading[2] }
  if (line.startsWith('>')) return { kind: 'quote', text: line.replace(/^>\s?/, '') }
  return { kind: 'paragraph', text: line }
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.split(/\r?\n/)
  const blocks: MarkdownBlock[] = []
  let index = 0
  while (index < lines.length) {
    if (!lines[index].trim()) {
      index += 1
      continue
    }
    const parsed: ParsedBlock =
      (CODE_FENCE.test(lines[index]) ? readCode(lines, index) : null) ??
      readMath(lines, index) ??
      readList(lines, index) ??
      readTable(lines, index) ?? [readLine(lines[index]), index + 1]
    blocks.push(parsed[0])
    index = parsed[1]
  }
  return blocks
}
