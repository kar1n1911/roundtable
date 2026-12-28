
import { t } from '../i18n'/** Splits a unified Git patch into files, hunks and numbered lines. */
export type DiffLineKind = 'added' | 'removed' | 'context' | 'hunk' | 'meta'

export interface DiffLine {
  kind: DiffLineKind
  text: string
  oldNumber: number | null
  newNumber: number | null
}

export interface DiffFile {
  path: string
  lines: DiffLine[]
  added: number
  removed: number
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/** Git quotes unusual paths and prefixes them with `a/` or `b/`. */
function cleanPath(rawPath: string): string {
  const unquoted = rawPath.replace(/^"|"$/g, '').replace(/\t.*$/, '')
  return unquoted.replace(/^[ab]\//, '')
}

function pathFromGitHeader(line: string): string {
  const separator = line.lastIndexOf(' b/')
  return separator < 0 ? line.slice('diff --git '.length) : cleanPath(line.slice(separator + 1))
}

class PatchReader {
  readonly files: DiffFile[] = []
  private current: DiffFile | null = null
  private oldNumber = 0
  private newNumber = 0
  /**
   * Lines the current hunk still owes. Counting them tells a removed `-- comment`
   * (shown as `--- comment`) apart from a real file header.
   */
  private oldRemaining = 0
  private newRemaining = 0

  read(line: string): void {
    if (this.oldRemaining > 0 || this.newRemaining > 0) this.readHunkLine(line)
    else this.readHeaderLine(line)
  }

  private startFile(path: string): DiffFile {
    this.current = { path, lines: [], added: 0, removed: 0 }
    this.files.push(this.current)
    return this.current
  }

  private readHeaderLine(line: string): void {
    if (line.startsWith('diff --git ')) {
      this.startFile(pathFromGitHeader(line))
      return
    }
    if (line.startsWith('--- ') && (!this.current || this.current.lines.some(isHunk))) {
      // A plain patch without `diff --git` lines starts each file here.
      this.startFile(cleanPath(line.slice(4)))
      return
    }
    if (line.startsWith('+++ ')) {
      const path = line.slice(4)
      if (this.current && path !== '/dev/null') this.current.path = cleanPath(path)
      return
    }
    const hunk = HUNK_HEADER.exec(line)
    if (hunk) this.startHunk(line, hunk)
    else if (this.current && isNotable(line)) this.push('meta', line, null, null)
  }

  private startHunk(line: string, hunk: RegExpExecArray): void {
    this.oldNumber = Number(hunk[1])
    this.oldRemaining = Number(hunk[2] ?? 1)
    this.newNumber = Number(hunk[3])
    this.newRemaining = Number(hunk[4] ?? 1)
    this.push('hunk', line, null, null)
  }

  private readHunkLine(line: string): void {
    const text = line.slice(1)
    if (line.startsWith('+')) {
      this.push('added', text, null, this.newNumber++)
      this.newRemaining -= 1
    } else if (line.startsWith('-')) {
      this.push('removed', text, this.oldNumber++, null)
      this.oldRemaining -= 1
    } else if (line.startsWith('\\')) {
      this.push('meta', line, null, null)
    } else {
      this.push('context', text, this.oldNumber++, this.newNumber++)
      this.oldRemaining -= 1
      this.newRemaining -= 1
    }
  }

  private push(
    kind: DiffLineKind,
    text: string,
    oldNumber: number | null,
    newNumber: number | null,
  ): void {
    const file = this.current ?? this.startFile(t('未命名文件'))
    file.lines.push({ kind, text, oldNumber, newNumber })
    if (kind === 'added') file.added += 1
    if (kind === 'removed') file.removed += 1
  }
}

function isHunk(line: DiffLine): boolean {
  return line.kind === 'hunk'
}

/** Header lines worth showing; `index` and similar plumbing is dropped. */
function isNotable(line: string): boolean {
  return /^(new file|deleted file|rename |old mode|new mode|Binary files|GIT binary|\\)/.test(line)
}

export function parseUnifiedDiff(patch: string): DiffFile[] {
  const reader = new PatchReader()
  const lines = patch.split('\n')
  if (lines.at(-1) === '') lines.pop()
  for (const line of lines) reader.read(line.replace(/\r$/, ''))
  return reader.files
}
