
import { t } from '../i18n'/** Reads the text of a `.docx` in the browser: ZIP directory, raw inflate, then `<w:t>` runs. */
const END_OF_DIRECTORY = 0x06054b50
const DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50
const MAX_COMMENT_LENGTH = 65_535
const MAX_XML_BYTES = 24 * 1024 * 1024
const DOCUMENT_PATH = 'word/document.xml'
const METHOD_STORED = 0
const METHOD_DEFLATED = 8

const XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

interface ZipEntry {
  method: number
  data: Uint8Array<ArrayBuffer>
}

function findDirectoryEnd(view: DataView): number {
  const earliest = Math.max(0, view.byteLength - 22 - MAX_COMMENT_LENGTH)
  for (let offset = view.byteLength - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === END_OF_DIRECTORY) return offset
  }
  throw new Error(t('ZIP 目录缺失'))
}

function findEntry(bytes: Uint8Array<ArrayBuffer>, wantedPath: string): ZipEntry {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const directoryEnd = findDirectoryEnd(view)
  const entryCount = view.getUint16(directoryEnd + 10, true)
  let offset = view.getUint32(directoryEnd + 16, true)

  for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
    if (view.getUint32(offset, true) !== DIRECTORY_ENTRY) throw new Error(t('ZIP 目录损坏'))
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const nameStart = offset + 46
    const path = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength))
    offset = nameStart + nameLength + extraLength + commentLength
    if (path !== wantedPath) continue

    if (view.getUint32(localOffset, true) !== LOCAL_HEADER) throw new Error(t('ZIP 条目损坏'))
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    return { method, data: bytes.slice(dataStart, dataStart + compressedSize) }
  }
  throw new Error(t('缺少正文'))
}

/** Counts bytes while inflating, so a crafted archive cannot exhaust memory. */
async function inflate(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let totalBytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    totalBytes += value.byteLength
    if (totalBytes > MAX_XML_BYTES) {
      await reader.cancel()
      throw new Error(t('正文过大'))
    }
    text += decoder.decode(value, { stream: true })
  }
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (original, entity: string) => {
    if (!entity.startsWith('#')) return XML_ENTITIES[entity] ?? original
    const isHex = entity[1].toLowerCase() === 'x'
    const codePoint = isHex ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : original
  })
}

function paragraphText(paragraphXml: string): string {
  let text = ''
  const runs = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g
  for (const [, runText, breakTag] of paragraphXml.matchAll(runs)) {
    if (runText !== undefined) text += decodeEntities(runText)
    else text += breakTag === 'tab' ? '\t' : '\n'
  }
  return text
}

async function readDocumentXml(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const entry = findEntry(bytes, DOCUMENT_PATH)
  if (entry.method === METHOD_STORED) return new TextDecoder().decode(entry.data)
  if (entry.method === METHOD_DEFLATED) return inflate(entry.data)
  throw new Error(t('不支持的压缩方式'))
}

export async function extractDocxText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  let documentXml: string
  try {
    documentXml = await readDocumentXml(bytes)
  } catch {
    throw new Error(t('无法提取文字，请检查格式、文档大小或密码保护'))
  }
  // Tracked deletions and field codes are not part of the visible text.
  const removed = /<w:(del|instrText|delText)(?=[\s>])[^>]*(?<!\/)>[\s\S]*?<\/w:\1>/g
  const visibleXml = documentXml.replace(removed, '')
  return visibleXml.split('</w:p>').map(paragraphText).join('\n').trimEnd()
}
