import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'

const ignored = new Set(['node_modules', '.git', '.orca'])
const extensions = ['.mjs', '.js', '.ts', '.tsx', '.cjs']
const isSource = file => extensions.includes(posix.extname(file))
const isTest = file => file.startsWith('tests/') || /^verify-.*\.mjs$/.test(posix.basename(file))
const limit = 60
const maxDepth = 4

function normalize(name) {
  if (typeof name !== 'string' || !name) return
  const file = posix.normalize(name.replaceAll('\\', '/'))
  if (/^(?:\/|[a-z]:|\.\.?(?:\/|$))/i.test(file) || file.endsWith('/')) return
  if (!file.split('/').some(part => ignored.has(part))) return file
}

function* walk(repo, targets, dir = '') {
  let entries
  try {
    entries = readdirSync(join(repo, dir), { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (ignored.has(entry.name) || entry.isSymbolicLink()) continue
    const file = dir + entry.name
    if (entry.isDirectory()) yield* walk(repo, targets, file + '/')
    else if (entry.isFile() && (targets.has(file) || isSource(file) || isTest(file))) yield file
  }
}

function read(repo, file) {
  try {
    return readFileSync(join(repo, file), 'utf8')
  } catch {
    return ''
  }
}

// Consume comments and quoted text before looking for literal module requests.
const imports = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|`(?:\\.|[^`\\])*`|\b(?:import|from|(?:import|require)\s*\()\s*(['"`])([^'"`\r\n]+)\1/g

function resolveImport(file, spec, known) {
  if (!/^\.\.?\//.test(spec)) return
  const base = posix.join(posix.dirname(file), spec.split(/[?#]/, 1)[0])
  if (known.has(base)) return base
  for (const ext of extensions) {
    if (known.has(base + ext)) return base + ext
  }
  for (const ext of extensions) {
    const index = posix.join(base, 'index' + ext)
    if (known.has(index)) return index
  }
}

// Files the given sources load through relative imports, directly or not. `extra` holds sources that are not in the repository.
export function dependencies(repo, files, extra = [], max = 300) {
  const known = { has: name => normalize(name) === name && existsSync(join(repo, name)) }
  const seen = new Set(files)
  const found = []
  const queue = [...files.filter(isSource).map(file => [file, read(repo, file)]), ...extra]
  for (const [file, text] of queue) {
    for (const [, , spec] of text.matchAll(imports)) {
      const next = spec && resolveImport(file, spec, known)
      if (!next || seen.has(next)) continue
      seen.add(next)
      try {
        if (!lstatSync(join(repo, next)).isFile()) continue
      } catch { continue }
      found.push(next)
      if (found.length === max) return found
      if (isSource(next)) queue.push([next, read(repo, next)])
    }
  }
  return found
}

function addPaths(needles, file) {
  needles.set(file, '路径')
  const name = posix.basename(file)
  if (name !== file) needles.set(name, '文件名')
}

function addErrors(needles, text) {
  const errors = /\bthrow\s+(?:new\s+)?Error\s*\(\s*(?:"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)'|`([^`]*)`)/g
  for (const [, double, single, template] of text.matchAll(errors)) {
    const parts = template === undefined ? [double ?? single] : template.split(/\$\{[^}]*\}/)
    for (const part of parts) {
      if (part.length >= 6 && /\p{Script=Han}/u.test(part)) needles.set(part, '错误信息')
    }
  }
}

function literalMatch(text, patterns) {
  for (const [needle, kind] of patterns) {
    if (text.includes(needle)) return `${kind}：${needle}`
  }
}

// Synchronous, read-only hints. Callers must validate write permissions separately.
export function analyze(repo, files) {
  const result = { direct: [], transitive: [], strings: [] }
  const targets = new Set(files.map(normalize).filter(Boolean).sort())
  if (!targets.size) return result
  const sources = [...walk(repo, targets)].sort()
  const known = new Set([...targets, ...sources])
  const reverse = new Map()
  const needles = new Map()
  for (const file of targets) addPaths(needles, file)
  for (const file of sources) {
    if (targets.has(file)) {
      addErrors(needles, read(repo, file))
      continue
    }
    if (!isSource(file)) continue
    const text = read(repo, file)
    for (const [, , spec] of text.matchAll(imports)) {
      if (!spec) continue
      const dependency = resolveImport(file, spec, known)
      if (!dependency) continue
      if (!reverse.has(dependency)) reverse.set(dependency, new Set())
      reverse.get(dependency).add(file)
    }
  }

  const seen = new Set(targets)
  let frontier = targets
  let remaining = limit
  const entryPoints = new Map()
  for (let depth = 1; depth <= maxDepth && frontier.size; depth++) {
    const next = new Set()
    for (const dependency of frontier) {
      for (const file of reverse.get(dependency) ?? []) {
        if (seen.has(file)) continue
        seen.add(file)
        next.add(file)
        const group = depth === 1 ? result.direct : result.transitive
        group.push({ file, reason: `第 ${depth} 层导入 ${dependency}` })
        if (!--remaining) return result
        // A test may launch an importing entry point (e.g. background.mjs) by name.
        if (!isTest(file) && depth < maxDepth) addPaths(entryPoints, file)
      }
    }
    frontier = next
  }

  // Target literals take priority over entry point references. Neither creates edges.
  const indirect = []
  for (const file of sources) {
    if (seen.has(file) || !isTest(file)) continue
    const text = read(repo, file)
    const reason = literalMatch(text, needles)
    if (reason) {
      result.strings.push({ file, reason })
      if (result.strings.length === remaining) break
    } else if (indirect.length < remaining) {
      const via = literalMatch(text, entryPoints)
      if (via) indirect.push({ file, reason: `引用导入方${via}` })
    }
  }
  result.strings.push(...indirect.slice(0, remaining - result.strings.length))
  return result
}
