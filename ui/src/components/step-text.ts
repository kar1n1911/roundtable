/**
 * Finds the steps, group headings and notes that models write into one dense paragraph, such as
 * `Relay：1) …。2) …。Windows 手测：…`. `StepText.swift` follows the same rules and shares the test cases.
 */
export type StepBlock =
  | { kind: 'text' | 'heading'; text: string }
  | { kind: 'step'; marker: string; depth: number; text: string }
  | { kind: 'callout'; label: string; text: string }

interface Marker {
  kind: 'marker'
  start: number
  end: number
  style: string
  number: number
  isLineStart: boolean
  /** Start of the sentence before it, or null when that belongs to the marker before. */
  sentence: number | null
}
interface Callout {
  kind: 'callout'
  start: number
  end: number
  label: string
}
interface Run {
  style: string
  markers: Marker[]
}

/** What may begin at a position: nothing, a step, or also a note. */
type Boundary = 'none' | 'step' | 'any'

const MARKERS: [style: string, pattern: RegExp][] = [
  ['(1)', /[(（](\d{1,2})[)）]/y],
  ['1)', /(\d{1,2})[)）]/y],
  ['1.', /(\d{1,2})\.(?=[\s\u4e00-\u9fff])/y],
  ['1、', /(\d{1,2})、/y],
  ['①', /([①-⑳])/y],
]
const CALLOUT =
  /((?:[a-z][a-z0-9_.+/ -]{0,18}?)?(?:手测|手动测试|手动验证|手工测试|手工验证|人工测试|人工验证|实测|整体验收|验收标准|验收方式|验收|注意事项|注意|备注|约束)|(?:manual (?:test|check|verification)s?|verification|acceptance(?: criteria)?|notes?|constraints?))[：:]/iy
const HEADING = /^([^，,、\n]{1,30})[：:]$/
const BRACKETS: Record<string, string> = { '(': ')', '（': ')', '[': ']', '【': ']' }
const CLOSING: Record<string, string> = { ')': ')', '）': ')', ']': ']', '】': ']' }

function readMarker(text: string, index: number) {
  for (const [style, pattern] of MARKERS) {
    pattern.lastIndex = index
    const match = pattern.exec(text)
    if (!match) continue
    const number = style === '①' ? match[1].charCodeAt(0) - 0x245f : Number(match[1])
    if (number > 0) return { style, number, end: pattern.lastIndex }
  }
  return null
}

/** The end of every bracket and code span that closes on its own line. Nothing is split inside them. */
function findSpans(text: string): Map<number, number> {
  const spans = new Map<number, number>()
  let open: { index: number; closer: string }[] = []
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\n') open = []
    if (char === '`') {
      const end = text.slice(index + 1).search(/[`\n]/) + index + 1
      if (end > index && text[end] === '`') {
        spans.set(index, end)
        index = end
      }
    } else if (BRACKETS[char]) {
      open.push({ index, closer: BRACKETS[char] })
    } else if (CLOSING[char]) {
      const level = open.findLastIndex(({ closer }) => closer === CLOSING[char])
      if (level >= 0) {
        spans.set(open[level].index, index)
        open.length = level
      }
    }
  }
  return spans
}

function boundaryAfter(text: string, index: number): Boundary {
  const char = text[index]
  if ('。！？!?'.includes(char)) return 'any'
  if ('；;：:'.includes(char)) return 'step'
  if (char !== '.') return 'none'
  if (/\s/.test(text[index + 1] ?? '')) return 'any'
  // `4.1)` is one number.
  return /\d/.test(text[index - 1] ?? '') ? 'none' : 'step'
}

function scan(text: string): (Marker | Callout)[] {
  const spans = findSpans(text)
  const cuts: (Marker | Callout)[] = []
  let boundary: Boundary = 'any'
  let isLineStart = true
  let sentence: number | null = 0
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (isLineStart && (text.startsWith('```', index) || text.startsWith('~~~', index))) {
      const close = char === '~' ? /\n[ \t]*~~~/g : /\n[ \t]*```/g
      close.lastIndex = index + 3
      index = close.test(text) ? close.lastIndex : text.length
      isLineStart = false
      boundary = 'none'
      continue
    }
    if (char === '\n') {
      index += 1
      sentence = index
      isLineStart = true
      boundary = 'any'
      continue
    }
    // A closing quote belongs to the sentence before it.
    if (/\s/.test(char) || (boundary !== 'none' && '”」』'.includes(char))) {
      index += 1
      continue
    }
    const marker = boundary === 'none' ? null : readMarker(text, index)
    if (marker) {
      cuts.push({ kind: 'marker', start: index, isLineStart, sentence, ...marker })
      index = marker.end
      sentence = null
      isLineStart = false
      boundary = 'none'
      continue
    }
    CALLOUT.lastIndex = index
    const callout = boundary === 'any' ? CALLOUT.exec(text) : null
    isLineStart = false
    if (callout) {
      cuts.push({ kind: 'callout', start: index, end: CALLOUT.lastIndex, label: callout[1] })
      index = CALLOUT.lastIndex
      sentence = null
      boundary = 'step'
      continue
    }
    const end = spans.get(index) ?? index
    boundary = end > index ? 'none' : boundaryAfter(text, index)
    index = end + 1
    if (boundary === 'any' || char === '；' || char === ';') sentence = index
  }
  return cuts
}

/** Only numbers that count up are steps. A lone `1)` is not. */
function findRuns(markers: Marker[]): Map<Marker, Run> {
  const runs = new Map<Marker, Run>()
  for (const [style] of MARKERS) {
    const candidates = markers.filter((marker) => marker.style === style)
    let run: Run = { style, markers: [] }
    const close = () => {
      if (run.markers.length > 1) for (const marker of run.markers) runs.set(marker, run)
    }
    candidates.forEach((marker, index) => {
      const last = run.markers.at(-1)
      if (last && marker.number === last.number + 1) {
        run.markers.push(marker)
      } else if (marker.number === 1 || (!last && candidates[index + 1]?.number === marker.number + 1)) {
        close()
        run = { style, markers: [marker] }
      }
    })
    close()
  }
  return runs
}

/** A list inside a step is numbered in another style, and the outer one usually goes on after it. */
function enter(run: Run, marker: Marker, outer: Run[]): Run[] {
  const level = outer.indexOf(run)
  if (level >= 0) return outer.slice(0, level + 1)
  const isInside = ({ style, markers }: Run) =>
    markers[markers.length - 1].start > marker.start || (!marker.isLineStart && style !== run.style)
  return [...outer.slice(0, outer.findLastIndex(isInside) + 1), run]
}

/** An unindented line after a step or a note is a paragraph of its own. */
function splitBody(body: string): [own: string, rest: string] {
  const lines = body.trim().split('\n')
  const next = lines.findIndex((line, index) => index > 0 && !/^\s+\S/.test(line))
  const own = next < 0 ? lines : lines.slice(0, next)
  return [own.map((line) => line.trim()).join('\n'), next < 0 ? '' : lines.slice(next).join('\n')]
}

export function splitSteps(source: string): StepBlock[] {
  const text = source.replace(/\r\n?/g, '\n').trim()
  const blocks: StepBlock[] = []
  const addText = (part: string) => {
    if (part.trim()) blocks.push({ kind: 'text', text: part.replace(/^\s*\n|\s+$/g, '') })
  }
  const all = scan(text)
  const runs = findRuns(all.filter((cut) => cut.kind === 'marker'))
  const cuts = all.filter((cut) => cut.kind === 'callout' || runs.has(cut))
  let outer: Run[] = []
  let begin = 0
  /** Gives the text up to `end` to the block that is open. */
  const fill = (end: number) => {
    const body = text.slice(begin, end)
    const last = blocks.at(-1)
    if (begin === 0 || (last?.kind !== 'step' && last?.kind !== 'callout')) return addText(body)
    const [own, rest] = splitBody(body)
    last.text = own
    addText(rest)
  }
  for (const cut of cuts) {
    if (cut.kind === 'callout') {
      fill(cut.start)
      blocks.push({ kind: 'callout', label: cut.label, text: '' })
      begin = cut.end
      continue
    }
    outer = enter(runs.get(cut)!, cut, outer)
    const depth = outer.length - 1
    const lead = depth === 0 && cut.sentence !== null ? HEADING.exec(text.slice(cut.sentence, cut.start).trim()) : null
    fill(lead ? cut.sentence! : cut.start)
    const last = blocks.at(-1)
    if (lead) {
      blocks.push({ kind: 'heading', text: lead[1].trim() })
    } else if (depth === 0 && last?.kind === 'callout' && !last.text) {
      // `验收：1) …` names the steps after it.
      blocks[blocks.length - 1] = { kind: 'heading', text: last.label }
    } else if (depth === 0 && last?.kind === 'text') {
      // The line above a list may name it too.
      const lineStart = last.text.lastIndexOf('\n') + 1
      const heading = HEADING.exec(last.text.slice(lineStart).trim())
      if (heading) {
        blocks.pop()
        addText(last.text.slice(0, lineStart))
        blocks.push({ kind: 'heading', text: heading[1].trim() })
      }
    }
    blocks.push({ kind: 'step', marker: String(cut.number), depth, text: '' })
    begin = cut.end
  }
  fill(text.length)
  return blocks
}

/** False for plain prose, which needs no layout. */
export function hasSteps(blocks: StepBlock[]): boolean {
  return blocks.some(({ kind }) => kind !== 'text')
}
