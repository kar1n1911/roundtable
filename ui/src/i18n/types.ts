/** Languages of the interface. */
export type Locale = 'zh' | 'en'
/** `system` follows the browser or the desktop. */
export type LocaleSetting = 'system' | Locale

export const LOCALE_SETTINGS: readonly LocaleSetting[] = ['system', 'zh', 'en']

/** Values for the `{name}` placeholders of a message. Empty ones leave nothing behind. */
export type MessageValues = Record<string, string | number | null | undefined | false>

export function resolveLocale(setting: LocaleSetting): Locale {
  if (setting !== 'system') return setting
  const preferred = typeof navigator === 'undefined' ? '' : navigator.language
  return /^zh\b/i.test(preferred) ? 'zh' : 'en'
}

export function fillMessage(message: string, values: MessageValues): string {
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    if (!(name in values)) return placeholder
    const value = values[name]
    return value === null || value === undefined || value === false ? '' : String(value)
  })
}
