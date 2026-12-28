import { type ReactNode, useLayoutEffect, useRef } from 'react'

/** Distance from the bottom within which a followed page keeps showing new content. */
const FOLLOW_DISTANCE_PX = 40

interface PageFrameProps {
  children: ReactNode
  /** Stays visible below the scrolling content. */
  footer?: ReactNode
  /** Changes when content was added at the end; the page then stays at the bottom. */
  followKey?: string | number
  /** `full` leaves the width to the window, for pages with columns of their own. */
  wide?: boolean | 'full'
}

export function PageFrame({ children, footer, followKey, wide }: PageFrameProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const isAtEnd = useRef(true)
  useLayoutEffect(() => {
    const element = scroller.current
    if (element && followKey !== undefined && isAtEnd.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [followKey])
  const width = wide === 'full' ? 'max-w-[1640px]' : wide ? 'max-w-[1180px]' : 'max-w-[860px]'
  return (
    <>
      <div
        ref={scroller}
        className="page-scroller min-h-0 flex-1 overflow-y-auto px-5 py-5"
        onScroll={({ currentTarget }) => {
          const { scrollHeight, scrollTop, clientHeight } = currentTarget
          isAtEnd.current = scrollHeight - scrollTop - clientHeight < FOLLOW_DISTANCE_PX
        }}
      >
        <div className={`@container/page mx-auto flex flex-col gap-4 ${width}`}>{children}</div>
      </div>
      {footer && (
        <footer className="max-h-[60%] shrink-0 overflow-y-auto px-5 pb-4">
          <div className={`mx-auto flex flex-col gap-2 ${width}`}>{footer}</div>
        </footer>
      )}
    </>
  )
}
