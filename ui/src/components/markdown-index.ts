/** Finds the sections of a document before they are mounted. */
import type { MarkdownBlock } from './markdown-parser'

/** Headings in the result and in the lineage can differ in numbering, emphasis and case. */
export const headingKey = (text: string) =>
  text.replace(/^[#\s]*(?:\d+(?:\.\d+)*[.、)]?\s+)?/, '').replace(/[*`_\s:：]/g, '').toLowerCase()

export interface HeadingPlace {
  block: number
  /** Position among all headings, which is also their order on the page. */
  heading: number
}

export type HeadingIndex = Map<string, HeadingPlace[]>

export function indexHeadings(blocks: MarkdownBlock[]): HeadingIndex {
  const index: HeadingIndex = new Map()
  let heading = 0
  blocks.forEach((item, block) => {
    if (item.kind !== 'heading') return
    const key = headingKey(item.text)
    index.set(key, [...(index.get(key) ?? []), { block, heading }])
    heading += 1
  })
  return index
}

/** `occurrence` counts from 0. A document with fewer sections of that name gives the last of them. */
export function findHeading(index: HeadingIndex, text: string, occurrence: number): HeadingPlace | undefined {
  const places = index.get(headingKey(text))
  return places?.[Math.min(occurrence, places.length - 1)]
}

/** How many earlier entries have the same heading. */
export function occurrenceOf(headings: string[], position: number): number {
  const key = headingKey(headings[position])
  return headings.slice(0, position).filter((text) => headingKey(text) === key).length
}
