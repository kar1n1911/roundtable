/** Mounts a long list in batches while the user scrolls, and scrolls to items that are not mounted yet. */
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type BatchRule, countFor, nextCount } from './progressive-rules'
import { t } from '../i18n'

/** Loads this far before the end comes into view. */
const MARGIN_PX = 800

/** A place to go to. Every click gets a new `seq`, so the same place can be chosen twice. */
export interface RevealTarget {
  id: string
  seq: number
}

export interface MoreItems {
  count: number
  remaining: number
  /** False once the list waits for a click. */
  isAutomatic: boolean
  load(byHand: boolean): void
}

/** `needed` items are mounted at once. The count never goes down again. */
export function useProgressive(total: number, rule: BatchRule, needed = 0): { count: number; more: MoreItems | null } {
  const [mounted, setMounted] = useState(rule.first)
  const [limit, setLimit] = useState(rule.auto ?? Infinity)
  const wanted = Math.max(mounted, countFor(needed, total, rule))
  // Without this, the items would go again when the target does.
  if (wanted > mounted) setMounted(wanted)
  const count = Math.min(total, wanted)
  if (count >= total) return { count, more: null }
  return {
    count,
    more: {
      count,
      remaining: total - count,
      isAutomatic: count < limit,
      load(byHand) {
        setMounted(nextCount(count, total, rule))
        if (byHand && count >= limit) setLimit(count + (rule.auto ?? 0))
      },
    },
  }
}

/** The element that scrolls up and down. Boxes that only scroll sideways are skipped. */
function scrollParent(element: Element): Element | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const scrolls = /auto|scroll/.test(getComputedStyle(parent).overflowY)
    if (scrolls && parent.scrollHeight > parent.clientHeight + 1) return parent
  }
  return null
}

function useAutoLoad(element: RefObject<Element | null>, more: MoreItems | null): void {
  const latest = useRef(more)
  latest.current = more
  const count = more?.count
  const isAutomatic = more?.isAutomatic ?? false
  useEffect(() => {
    if (!element.current || !isAutomatic) return
    if (typeof IntersectionObserver === 'undefined') {
      latest.current?.load(false)
      return
    }
    // The margin only counts for the root itself, so it has to be the box that scrolls.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return
        observer.disconnect()
        latest.current?.load(false)
      },
      { root: scrollParent(element.current), rootMargin: `${MARGIN_PX}px 0px` },
    )
    observer.observe(element.current)
    return () => observer.disconnect()
    // After each batch the end is observed again, because it may still be in view.
  }, [element, count, isAutomatic])
}

function LoadButton({ more }: { more: MoreItems }) {
  return (
    <button type="button" className="btn btn-ghost" onClick={() => more.load(true)}>
      {t('继续加载（剩余 {count}）', { count: more.remaining })}
    </button>
  )
}

interface LoadMoreProps {
  more: MoreItems | null
  /** How many items one counted item stands for, such as the rows of a group. */
  remaining?: number
}

export function LoadMore({ more, remaining }: LoadMoreProps) {
  const element = useRef<HTMLDivElement>(null)
  useAutoLoad(element, more)
  if (!more) return null
  return (
    <div ref={element} className="flex justify-center py-2">
      <LoadButton more={{ ...more, remaining: remaining ?? more.remaining }} />
    </div>
  )
}

/** The same at the end of a table. */
export function LoadMoreRow({ more, remaining, columns }: LoadMoreProps & { columns: number }) {
  const element = useRef<HTMLTableSectionElement>(null)
  useAutoLoad(element, more)
  if (!more) return null
  return (
    <tbody ref={element}>
      <tr>
        <td colSpan={columns} className="text-center">
          <LoadButton more={{ ...more, remaining: remaining ?? more.remaining }} />
        </td>
      </tr>
    </tbody>
  )
}

/** Scrolls now and once more in the next frame, unless the user takes over. Returns how to call it off. */
export function revealElement(element: Element, block: ScrollLogicalPosition): () => void {
  const takeovers = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  const cancel = () => {
    cancelAnimationFrame(frame)
    for (const name of takeovers) window.removeEventListener(name, cancel)
  }
  element.scrollIntoView({ block })
  const frame = requestAnimationFrame(() => {
    element.scrollIntoView({ block })
    cancel()
  })
  for (const name of takeovers) window.addEventListener(name, cancel, { passive: true })
  return cancel
}

/** Goes to a target after the render that mounted it. A newer target calls off the older one. */
export function useReveal(
  target: { seq: number } | null | undefined,
  find: () => Element | null | undefined,
  block: ScrollLogicalPosition,
): void {
  const seq = target?.seq
  useLayoutEffect(() => {
    const element = seq === undefined ? null : find()
    return element ? revealElement(element, block) : undefined
    // `find` is a new function on every render. Only a new target scrolls.
  }, [seq])
}
