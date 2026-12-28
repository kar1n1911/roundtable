/** Appearance and language in the title bar: a pill that opens styles, language, font and size. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useStudio, useStudioState } from '../app/studio'
import { LOCALE_SETTINGS, t } from '../i18n'
import {
  FONTS,
  FONT_LABELS,
  FONT_SCALES,
  FONT_SCALE_LABELS,
  LOCALE_LABELS,
  VISUAL_STYLES,
  type VisualStyle,
} from '../state/theme'
import { Segmented } from './fields'
import { Icon } from './icons'

/** The attribute gives the preview the real tokens of its style. */
function StylePreview({ style }: { style: VisualStyle }) {
  return (
    <span
      data-style={style.id}
      className="flex h-14 w-full overflow-hidden rounded-md border border-line bg-canvas"
    >
      <span className="w-1/4 border-r border-line bg-rail" />
      <span className="flex flex-1 flex-col justify-center gap-1.5 px-2.5">
        <span className="font-heading text-[15px] leading-none text-ink">{t('Aa 圆桌')}</span>
        <span className="flex h-5 items-center gap-1.5 rounded border border-line bg-surface px-1.5">
          <span className="h-1.5 w-6 rounded-full bg-(--rt-cta)" />
          <span className="h-1 w-8 rounded-full bg-muted" />
        </span>
      </span>
    </span>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="section-label font-sans">{title}</h2>
      {children}
    </section>
  )
}

function StyleCards() {
  const { setPreferences } = useStudio()
  const activeStyle = useStudioState((state) => state.style)
  return (
    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={t('界面风格')}>
      {VISUAL_STYLES.map((style) => (
        <button
          key={style.id}
          type="button"
          data-style-option={style.id}
          aria-pressed={style.id === activeStyle}
          className="flex flex-col gap-1 rounded-lg border border-line p-2 text-left hover:bg-raised aria-pressed:border-accent"
          onClick={() => setPreferences({ style: style.id })}
        >
          <StylePreview style={style} />
          <span className="flex items-center justify-between font-medium">
            {t(style.name)}
            {style.id === activeStyle && <Icon name="check" size={14} />}
          </span>
          <span className="text-xs text-muted">{t(style.description)}</span>
        </button>
      ))}
    </div>
  )
}

function FontButtons() {
  const { setPreferences } = useStudio()
  const activeFont = useStudioState((state) => state.font)
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('字体')}>
      {FONTS.map((font) => (
        <button
          key={font}
          type="button"
          role="radio"
          data-font-option={font}
          aria-checked={font === activeFont}
          className={`btn ${font === activeFont ? 'btn-selected' : 'btn-outline'}`}
          // Each name is set in its own font. The style default has no font of its own.
          style={{ fontFamily: `var(--rt-stack-${font}, inherit)` }}
          onClick={() => setPreferences({ font })}
        >
          {FONT_LABELS[font]}
        </button>
      ))}
    </div>
  )
}

function AppearancePanel() {
  const { setPreferences } = useStudio()
  const localeSetting = useStudioState((state) => state.localeSetting)
  const fontScale = useStudioState((state) => state.fontScale)
  return (
    <div
      role="group"
      aria-label={t('外观与语言')}
      className="popover absolute top-full right-3 mt-2 sm:right-0 flex max-h-[calc(100vh-72px)] w-[min(460px,calc(100vw-24px))] flex-col gap-4 overflow-y-auto p-4"
    >
      <Section title={t('界面风格')}>
        <StyleCards />
      </Section>
      <Section title={t('界面语言')}>
        <Segmented
          className="self-start"
          label={t('界面语言')}
          value={localeSetting}
          options={LOCALE_SETTINGS.map((value) => ({ value, label: LOCALE_LABELS[value] }))}
          onChange={(value) => setPreferences({ localeSetting: value })}
        />
      </Section>
      <Section title={t('字体')}>
        <FontButtons />
      </Section>
      <Section title={t('字号')}>
        <Segmented
          className="self-start"
          label={t('字号')}
          value={fontScale}
          options={FONT_SCALES.map((value) => ({ value, label: FONT_SCALE_LABELS[value] }))}
          onChange={(value) => setPreferences({ fontScale: value })}
        />
      </Section>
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
    <div ref={root} className="sm:relative">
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
