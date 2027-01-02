/** Shows model output. It never becomes HTML, a link or an image. */
import { type ReactNode, memo, useLayoutEffect, useMemo, useRef } from 'react'
import { useStudioState } from '../app/studio'
import { MathText } from './MathText'
import { LoadMore, revealElement, useProgressive } from './Progressive'
import { findHeading, headingKey, indexHeadings } from './markdown-index'
import { type MarkdownBlock, parseMarkdown } from './markdown-parser'
import { BLOCK_BATCH } from './progressive-rules'
import { t } from '../i18n'

/** Code, bold, escaped characters, `$$…$$`, `\(…\)`, `\[…\]`, `$…$` and review verdicts. */
const INLINE_TOKEN =
  /`[^`\n]+`|\*\*[^*\n]+\*\*|\\[$\\]|\$\$.+?\$\$|\\\(.+?\\\)|\\\[.+?\\\]|\$(?![\s$])(?:\\.|[^$\\\n])+(?<!\s)\$(?![\d$])|\[(?:OK|DISPUTE)\]/g

function renderToken(token: string, key: number): ReactNode {
  if (token.startsWith('`')) return <code key={key}>{token.slice(1, -1)}</code>
  if (token.startsWith('**')) return <strong key={key}>{renderInline(token.slice(2, -2))}</strong>
  if (token === '[OK]') return <VerdictBadge key={key} verdict="ok" />
  if (token === '[DISPUTE]') return <VerdictBadge key={key} verdict="dispute" />
  if (token === '\\$' || token === '\\\\') return token.slice(1)
  const display = token.startsWith('$$') || token.startsWith('\\[')
  const width = token.startsWith('$') && !display ? 1 : 2
  return <MathText key={key} tex={token.slice(width, -width).trim()} source={token} display={display} />
}

export function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  let consumed = 0
  for (const match of text.matchAll(INLINE_TOKEN)) {
    parts.push(text.slice(consumed, match.index), renderToken(match[0], match.index))
    consumed = match.index + match[0].length
  }
  parts.push(text.slice(consumed))
  return parts
}

export function VerdictBadge({ verdict }: { verdict: 'ok' | 'dispute' }) {
  const isDispute = verdict === 'dispute'
  return (
    <span className={`badge ${isDispute ? 'badge-danger' : 'badge-good'} font-mono`}>
      {isDispute ? t('DISPUTE 有争议') : t('OK 无争议')}
    </span>
  )
}

function Block({ block }: { block: MarkdownBlock }) {
  switch (block.kind) {
    case 'heading':
      return block.level <= 2 ? <h2>{renderInline(block.text)}</h2> : <h3>{renderInline(block.text)}</h3>
    case 'paragraph':
      return <p>{renderInline(block.text)}</p>
    case 'quote':
      return <blockquote>{renderInline(block.text)}</blockquote>
    case 'code':
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      )
    case 'math':
      return <MathText tex={block.tex} source={block.source} display />
    case 'rule':
      return <hr />
    case 'list': {
      const items = block.items.map((item, index) => <li key={index}>{renderInline(item)}</li>)
      return block.ordered ? <ol start={block.start}>{items}</ol> : <ul>{items}</ul>
    }
    case 'table':
      return (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {block.header.map((cell, index) => (
                  <th key={index}>{renderInline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index}>{renderInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

/** Reports are long and polling re-renders often, so unchanged text is not parsed again. */
export const Markdown = memo(function Markdown({ source }: { source: string }) {
  // The verdict badges are translated, and `memo` stops the render that starts in `App`.
  useStudioState((state) => state.locale)
  const blocks = useMemo(() => parseMarkdown(source), [source])
  return (
    <article className="markdown">
      {blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </article>
  )
})

/** A section to go to, mounted or not. */
export interface SectionTarget {
  heading: string
  /** Which one, counted from 0, when several sections have this heading. */
  occurrence: number
  seq: number
}

interface LongMarkdownProps {
  source: string
  target?: SectionTarget | null
  onMissing?(): void
}

/** For whole documents, which are mounted in batches. Shorter texts use `Markdown`. */
export const LongMarkdown = memo(function LongMarkdown({ source, target, onMissing }: LongMarkdownProps) {
  useStudioState((state) => state.locale)
  const article = useRef<HTMLElement>(null)
  const blocks = useMemo(() => parseMarkdown(source), [source])
  const index = useMemo(() => indexHeadings(blocks), [blocks])
  const place = target ? findHeading(index, target.heading, target.occurrence) : undefined
  // A heading that only matches as it is displayed needs the whole document.
  const needed = !target ? 0 : place ? place.block + 1 : blocks.length
  const { count, more } = useProgressive(blocks.length, BLOCK_BATCH, needed)
  useLayoutEffect(() => {
    if (!target) return undefined
    const headings = [...(article.current?.querySelectorAll('h2, h3') ?? [])]
    const key = headingKey(target.heading)
    const element = place ? headings[place.heading] : headings.find((item) => headingKey(item.textContent ?? '') === key)
    if (element) return revealElement(element, 'start')
    onMissing?.()
    return undefined
    // New text below the same target must not scroll again.
  }, [target?.seq])
  return (
    <article ref={article} className="markdown">
      {blocks.slice(0, count).map((block, position) => (
        <Block key={position} block={block} />
      ))}
      <LoadMore more={more} />
    </article>
  )
})
