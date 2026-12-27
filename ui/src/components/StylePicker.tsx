/** The style switcher in the title bar: a pill that opens four live previews. */
import { useEffect, useRef, useState } from 'react'
import { useStudio, useStudioState } from '../app/studio'
import { VISUAL_STYLES, type VisualStyle } from '../state/theme'
import { Icon } from './icons'

/** The attribute gives the preview the real tokens of its style. */
function StylePreview({ style }: { style: VisualStyle }) {
  return (
    <span
      data-style={style.id}
      className="flex h-16 w-full overflow-hidden rounded-md border border-line bg-canvas"
    >
      <span className="w-1/4 border-r border-line bg-rail" />
      <span className="flex flex-1 flex-col justify-center gap-1.5 px-2.5">
        <span className="font-heading text-[15px] leading-none text-ink">Aa 圆桌</span>
        <span className="flex h-5 items-center gap-1.5 rounded border border-line bg-surface px-1.5">
          <span className="h-1.5 w-6 rounded-full bg-(--rt-cta)" />
          <span className="h-1 w-8 rounded-full bg-muted" />
        </span>
      </span>
    </span>
  )
}

export function StylePicker() {
  const { setStyle } = useStudio()
  const activeStyle = useStudioState((state) => state.style)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  const active = VISUAL_STYLES.find((style) => style.id === activeStyle) ?? VISUAL_STYLES[0]
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        id="style-switcher"
        className="btn btn-outline"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`界面风格：${active.name}`}
        title={`界面风格 · ${active.englishName}`}
        onClick={() => setOpen(!open)}
      >
        <span className="size-3 rounded-full border border-line bg-(--rt-cta)" />
        <span className="hidden lg:inline">{active.name}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div
          role="group"
          aria-label="界面风格"
          className="popover absolute top-full right-0 mt-2 grid w-[min(460px,calc(100vw-24px))] grid-cols-2 gap-2 p-3"
        >
          {VISUAL_STYLES.map((style) => (
            <button
              key={style.id}
              type="button"
              data-style-option={style.id}
              aria-pressed={style.id === activeStyle}
              className="flex flex-col gap-1.5 rounded-lg border border-transparent p-2 text-left hover:bg-raised aria-pressed:border-accent"
              onClick={() => {
                setStyle(style.id)
                setOpen(false)
              }}
            >
              <StylePreview style={style} />
              <span className="flex items-center justify-between font-medium">
                {style.name}
                {style.id === activeStyle && <Icon name="check" size={14} />}
              </span>
              <span className="text-xs text-muted">{style.description}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
