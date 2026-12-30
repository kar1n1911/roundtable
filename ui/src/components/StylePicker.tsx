/** Appearance and language in the title bar: a pill that opens styles, language, font and size. */
import { useEffect, useRef, useState } from 'react'
import { useStudioState } from '../app/studio'
import { t } from '../i18n'
import { VISUAL_STYLES } from '../state/theme'
import { AppearanceSettings } from './AppearanceSettings'
import { Icon } from './icons'

function AppearancePanel() {
  return (
    <div
      role="group"
      aria-label={t('外观与语言')}
      className="popover absolute top-full right-3 mt-2 sm:right-0 max-h-[calc(100vh-72px)] w-[min(460px,calc(100vw-24px))] overflow-y-auto p-4"
    >
      <AppearanceSettings />
    </div>
  )
}

export function StylePicker() {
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
    <div ref={root} className="hidden sm:relative sm:block">
      <button
        type="button"
        id="style-switcher"
        className="btn btn-outline"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={t('外观与语言：{name}', { name: t(active.name) })}
        title={t('外观与语言')}
        onClick={() => setOpen(!open)}
      >
        <span className="size-3 rounded-full border border-line bg-(--rt-cta)" />
        <span className="hidden lg:inline">{t(active.name)}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && <AppearancePanel />}
    </div>
  )
}
