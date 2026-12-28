/** Turns a dropped file into bounded plain text. Limits match the engine's own reader. */
import type { StudyMaterial } from '../protocol/types'
import { extractDocxText } from './docx-text'
import { t } from '../i18n'

export const MAX_MATERIALS = 6
const MAX_FILE_BYTES = 6 * 1024 * 1024
const MAX_TOTAL_BYTES = 192 * 1024
const MAX_CHARACTERS = 16_000
const HEAD_CHARACTERS = 9_600
const TAIL_CHARACTERS = 6_400
const UNSUPPORTED_FORMATS = new Set(['pdf', 'doc'])

function clipText(text: string): { text: string; clipped: boolean } {
  // Array.from splits by code point, so an emoji or rare character is never cut in half.
  const characters = Array.from(text)
  if (characters.length <= MAX_CHARACTERS) return { text, clipped: false }
  const head = characters.slice(0, HEAD_CHARACTERS).join('')
  const tail = characters.slice(-TAIL_CHARACTERS).join('')
  return { text: t('{head}\n[导入节选，已省略中段]\n{tail}', { head, tail }), clipped: true }
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(t('请使用 UTF-8 文本或 .docx'))
  }
}

export async function extractMaterial(file: File): Promise<StudyMaterial> {
  if (!file.size || file.size > MAX_FILE_BYTES) throw new Error(t('请选择非空且不超过 6 MiB 的文件'))
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (UNSUPPORTED_FORMATS.has(extension)) throw new Error(t('暂不支持此格式，请另存为 .docx 或文本'))
  const bytes = new Uint8Array(await file.arrayBuffer())
  const rawText = extension === 'docx' ? await extractDocxText(bytes) : decodeUtf8(bytes)
  const text = rawText.replace(/\r\n?/g, '\n').trim()
  if (!text || text.includes('\0')) throw new Error(t('未找到可读文字，扫描件请先做 OCR'))
  return { name: file.name, ...clipText(text) }
}

/** Adds one file to the current list, or throws the reason it cannot be added. */
export async function addMaterial(
  materials: StudyMaterial[],
  file: File,
): Promise<StudyMaterial[]> {
  if (materials.length >= MAX_MATERIALS) throw new Error(t('最多添加 {MAX_MATERIALS} 份材料', { MAX_MATERIALS }))
  if (materials.some((material) => material.name === file.name)) throw new Error(t('文件重名'))
  const next = [...materials, await extractMaterial(file)]
  const totalBytes = new TextEncoder().encode(JSON.stringify(next)).length
  if (totalBytes > MAX_TOTAL_BYTES) throw new Error(t('材料合计超过 192 KiB'))
  return next
}
