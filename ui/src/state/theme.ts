/** Appearance and language: styles, fonts, text sizes. Their tokens live in `styles/themes.css`. */
import type { HostStorage } from '../bridge/types'
import {
  LOCALE_SETTINGS,
  type Locale,
  type LocaleSetting,
  type Message,
  localizedLabels,
  resolveLocale,
  setActiveLocale,
} from '../i18n'

export type StyleId = 'paper' | 'minimal' | 'obsidian' | 'glass'
/** `theme` keeps the fonts each style was designed with. */
export type FontId = 'theme' | 'sans' | 'serif' | 'rounded' | 'mono'
export type FontScale = 'compact' | 'default' | 'large'

export interface VisualStyle {
  id: StyleId
  name: Message
  englishName: string
  description: Message
}

export const VISUAL_STYLES: VisualStyle[] = [
  {
    id: 'paper',
    name: '纸墨学术',
    englishName: 'Editorial Paper',
    description: '暖白纸面、墨绿点缀、衬线标题',
  },
  {
    id: 'minimal',
    name: '极简暖灰',
    englishName: 'Utilitarian Minimal',
    description: '骨白底色、扁平卡片、炭黑按钮',
  },
  {
    id: 'obsidian',
    name: '冷峻工程',
    englishName: 'Linear Obsidian',
    description: '高密度深色、细线分隔、薄荷青',
  },
  {
    id: 'glass',
    name: '深邃微光',
    englishName: 'Midnight Glass',
    description: '纯黑底色、双层边框、胶囊控件',
  },
]

export const FONT_LABELS = localizedLabels<FontId>({
  theme: '风格默认',
  sans: '现代无衬线',
  serif: '编辑衬线',
  rounded: '人文圆体',
  mono: '技术等宽',
})
export const FONT_SCALE_LABELS = localizedLabels<FontScale>({
  compact: '紧凑',
  default: '标准',
  large: '舒展',
})
export const LOCALE_LABELS = localizedLabels<LocaleSetting>({
  system: '跟随系统',
  zh: '简体中文',
  en: 'English',
})

export const FONTS = Object.keys(FONT_LABELS) as FontId[]
export const FONT_SCALES = Object.keys(FONT_SCALE_LABELS) as FontScale[]
const STYLES = VISUAL_STYLES.map((style) => style.id)

export interface Preferences {
  style: StyleId
  font: FontId
  fontScale: FontScale
  localeSetting: LocaleSetting
}

export const DEFAULT_PREFERENCES: Preferences = {
  style: 'paper',
  font: 'theme',
  fontScale: 'default',
  localeSetting: 'system',
}

const STORAGE_KEYS: Record<keyof Preferences, string> = {
  style: 'rt-ui-style',
  font: 'rt-ui-font',
  fontScale: 'rt-ui-font-scale',
  localeSetting: 'rt-ui-locale',
}

/** Applies the preferences to the page and returns the language they resolve to. */
export function applyPreferences(preferences: Preferences): Locale {
  const root = document.documentElement
  const locale = resolveLocale(preferences.localeSetting)
  root.dataset.style = preferences.style
  root.dataset.font = preferences.font
  root.dataset.fontScale = preferences.fontScale
  root.lang = locale === 'zh' ? 'zh-CN' : 'en'
  setActiveLocale(locale)
  return locale
}

/** Preferences are optional: an unreadable store or an unknown value falls back to the default. */
async function loadChoice<Key extends keyof Preferences>(
  storage: HostStorage,
  key: Key,
  choices: readonly Preferences[Key][],
): Promise<Preferences[Key]> {
  const stored = await storage.get<unknown>(STORAGE_KEYS[key]).catch(() => null)
  return choices.find((choice) => choice === stored) ?? DEFAULT_PREFERENCES[key]
}

export async function loadPreferences(storage: HostStorage): Promise<Preferences> {
  const [style, font, fontScale, localeSetting] = await Promise.all([
    loadChoice(storage, 'style', STYLES),
    loadChoice(storage, 'font', FONTS),
    loadChoice(storage, 'fontScale', FONT_SCALES),
    loadChoice(storage, 'localeSetting', LOCALE_SETTINGS),
  ])
  return { style, font, fontScale, localeSetting }
}

export async function savePreferences(
  storage: HostStorage,
  changes: Partial<Preferences>,
): Promise<void> {
  const keys = Object.keys(changes) as (keyof Preferences)[]
  await Promise.all(keys.map((key) => storage.set(STORAGE_KEYS[key], changes[key])))
}
