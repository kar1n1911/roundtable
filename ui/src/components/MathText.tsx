/** Renders one TeX expression as MathML with the vendored Temml. */
import { useLayoutEffect, useRef } from 'react'
import temml from '../../../src/orca/vendor/temml.js'

const MAX_TEX_LENGTH = 8192

interface MathTextProps {
  tex: string
  /** The expression with its delimiters, shown when it cannot be rendered. */
  source: string
  display: boolean
}

/** Temml builds nodes itself; `trust: false` refuses links, images and custom HTML. */
function renderMath(tex: string, target: HTMLElement, display: boolean): boolean {
  if (!tex || tex.length > MAX_TEX_LENGTH) return false
  try {
    temml.render(tex, target, {
      displayMode: display,
      trust: false,
      throwOnError: true,
      maxExpand: 500,
      maxSize: [10, 100],
    })
    return !target.querySelector('a, img, [href], [src]')
  } catch {
    return false
  }
}

export function MathText({ tex, source, display }: MathTextProps) {
  const target = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const element = target.current
    if (!element || renderMath(tex, element, display)) return
    const code = document.createElement('code')
    code.textContent = source
    element.replaceChildren(code)
  }, [tex, source, display])
  return <span ref={target} className={display ? 'equation' : undefined} title={source} />
}
