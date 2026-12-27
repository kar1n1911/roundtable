/** The four built-in visual styles. Their tokens live in `styles/themes.css`. */
import type { HostStorage } from '../bridge/types'

export type StyleId = 'paper' | 'minimal' | 'obsidian' | 'glass'

export interface VisualStyle {
  id: StyleId
  name: string
  englishName: string
  description: string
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

export const DEFAULT_STYLE: StyleId = 'paper'
const STORAGE_KEY = 'rt-ui-style'

function isStyleId(value: unknown): value is StyleId {
  return VISUAL_STYLES.some((style) => style.id === value)
}

export function applyStyle(style: StyleId): void {
  document.documentElement.dataset.style = style
}

/** Preferences are optional: an unreadable store falls back to the default style. */
export async function loadStyle(storage: HostStorage): Promise<StyleId> {
  try {
    const stored = await storage.get<unknown>(STORAGE_KEY)
    return isStyleId(stored) ? stored : DEFAULT_STYLE
  } catch {
    return DEFAULT_STYLE
  }
}

export function saveStyle(storage: HostStorage, style: StyleId): Promise<void> {
  return storage.set(STORAGE_KEY, style)
}
