/** Text files added to a goal, a question or a change. They travel inside the text itself. */
import { t } from '../../i18n'

export interface Attachment {
  name: string
  text: string
}

export const MAX_FILES = 5
const MAX_FILE_BYTES = 32 * 1024
const EXTENSIONS = ['md', 'txt', 'json', 'rs', 'ts', 'tsx', 'js', 'py', 'swift', 'csv', 'toml', 'yaml', 'yml']
export const ACCEPTED_FILES = EXTENSIONS.map((extension) => `.${extension}`).join(',')

/** Bilingual, because the marks stay in saved runs when the language of the interface changes. */
const START = '\n\n## 参考文件 / Reference files\n'
const END = '\n（参考文件结束 / End of files）'

export async function readAttachment(file: File): Promise<Attachment> {
  const { name } = file
  const extension = name.split('.').at(-1)?.toLowerCase() ?? ''
  if (!EXTENSIONS.includes(extension)) throw new Error(t('{name}：只支持文本和代码文件', { name }))
  if (file.size >= MAX_FILE_BYTES) throw new Error(t('{name}：文件需小于 32 KiB', { name }))
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    return { name, text }
  } catch {
    throw new Error(t('{name}：不是 UTF-8 文本', { name }))
  }
}

/** A new file replaces the one with the same name. */
export function addAttachments(current: Attachment[], added: Attachment[]): Attachment[] {
  const names = new Set(added.map(({ name }) => name))
  const next = [...current.filter(({ name }) => !names.has(name)), ...added]
  if (next.length > MAX_FILES) throw new Error(t('最多添加 {count} 个文件', { count: MAX_FILES }))
  return next
}

/** The fence is longer than any inside the file, so the file cannot end its own block. */
function fenced({ name, text }: Attachment): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length))
  const fence = '`'.repeat(longest + 1)
  return `\n### ${name}\n${fence}\n${text}\n${fence}\n`
}

export const withAttachments = (text: string, files: Attachment[]): string =>
  files.length ? `${text}${START}${files.map(fenced).join('')}${END}` : text

/** What the user wrote, and apart from it the files. The engine may append a change behind them. */
export function splitAttachments(source: string): { text: string; files: string } {
  const start = source.indexOf(START)
  const end = source.lastIndexOf(END)
  if (start < 0 || end < start) return { text: source, files: '' }
  return {
    text: (source.slice(0, start) + source.slice(end + END.length)).trim(),
    files: source.slice(start + START.length, end).trim(),
  }
}
