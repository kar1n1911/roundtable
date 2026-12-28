/**
 * Interface texts. The Chinese text is the key, so the source stays readable and Chinese needs no
 * dictionary. `Message` only accepts keys of the English one: a missing translation fails the
 * type check.
 *
 * The active locale belongs to the module, because errors and notices are also written outside
 * of React. `App` subscribes to the locale in the store and renders everything below it again.
 */
import { EN } from './en'
import { type Locale, type MessageValues, fillMessage } from './types'

export * from './types'

export type Message = keyof typeof EN

let activeLocale: Locale = 'zh'

export function setActiveLocale(locale: Locale): void {
  activeLocale = locale
}

export function getActiveLocale(): Locale {
  return activeLocale
}

export function t(message: Message, values?: MessageValues): string {
  const text: string = activeLocale === 'en' ? EN[message] : message
  return values ? fillMessage(text, values) : text
}

/** A label table that translates when it is read, so module constants follow the language. */
export function localizedLabels<Key extends string>(
  labels: Record<Key, Message>,
): Readonly<Record<Key, string>> {
  const table = {} as Record<Key, string>
  for (const key of Object.keys(labels) as Key[]) {
    Object.defineProperty(table, key, { enumerable: true, get: () => t(labels[key]) })
  }
  return table
}
