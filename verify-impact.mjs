import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { analyze } from './src/impact.mjs'

const names = items => items.map(item => item.file)
function check(groups) {
  const items = [...groups.direct, ...groups.transitive, ...groups.strings]
  const files = new Set(names(items))
  assert.ok(items.length <= 60, `影响分析返回了 ${items.length} 项`)
  assert.equal(files.size, items.length, '影响分析结果有重复')
  for (const { file, reason } of items) {
    assert.ok(typeof reason === 'string' && reason.length > 0, file)
    assert.doesNotMatch(file, /(^|\/)(node_modules|\.git|\.orca)\//)
  }
  return files
}

const temp = mkdtempSync(join(tmpdir(), 'verify-impact-'))
try {
  function put(file, content) {
    const path = join(temp, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  put('src/background.mjs', [
    "throw Error('计划文件不存在')",
    "throw new Error('无法读取计划任务')",
    "throw Error('太短了')",
    "throw Error('not a Chinese error')"
  ].join('\n'))
  put('src/a.ts', "import type { Task } from './background.mjs'\nimport './c'")
  put('src/b.tsx', "import './a'")
  put('src/c.js', "import './b'")
  put('src/d.mjs', "import './c.js'")
  put('verify-too-deep.mjs', "import './src/d.mjs'")
  put('src/comment.js', "// import './background.mjs'\nconst example = \"require('./background.mjs')\"")
  put('tests/load.cjs', "require('../src/background.mjs')")
  put('verify-import.mjs', "await import('./src/background.mjs')")
  put('verify-run.mjs', "execFile(process.execPath, ['background.mjs'], { windowsHide: true })")
  put('tests/path.js', "read('src/background.mjs')")
  put('tests/nested/error.ts', 'assert.throws(run, /计划文件不存在/)')
  put('verify-error.mjs', 'assert.throws(run, /无法读取计划任务/)')
  put('tests/short.js', 'assert.throws(run, /太短了|not a Chinese error/)')
  put('other.js', "read('src/background.mjs')")
  for (const dir of ['node_modules', '.git', '.orca']) {
    put(dir + '/verify-hidden.mjs', "import '../src/background.mjs'")
  }

  const result = analyze(temp, ['src\\background.mjs', './src/background.mjs'])
  check(result)
  assert.deepEqual(names(result.direct), ['src/a.ts', 'tests/load.cjs', 'verify-import.mjs'])
  assert.deepEqual(names(result.transitive), ['src/b.tsx', 'src/c.js', 'src/d.mjs'])
  assert.deepEqual(names(result.strings), [
    'tests/nested/error.ts', 'tests/path.js', 'verify-error.mjs', 'verify-run.mjs'
  ])
  assert.deepEqual(analyze(temp, []), { direct: [], transitive: [], strings: [] })

  // An integration test can start a process without importing any of its modules.
  put('src/engine.mjs', 'throw Error(`无法初始化执行器${name}`)')
  put('src/service.mjs', "import { run } from './engine.mjs'")
  put('runner.mjs', "import './src/service.mjs'")
  put('verify-launch.mjs', "execFile(process.execPath, ['runner.mjs'], { windowsHide: true })")
  put('verify-message.mjs', 'assert.match(message, /无法初始化执行器/)')
  put('verify-both.mjs', "import './src/service.mjs'\nread('src/engine.mjs')")
  const engine = analyze(temp, ['src/engine.mjs'])
  check(engine)
  assert.deepEqual(names(engine.direct), ['src/service.mjs'])
  assert.deepEqual(names(engine.transitive), ['runner.mjs', 'verify-both.mjs'])
  assert.deepEqual(names(engine.strings), ['verify-message.mjs', 'verify-launch.mjs'])
  const combined = analyze(temp, ['src/engine.mjs', 'src/service.mjs'])
  check(combined)
  assert.deepEqual(names(combined.direct), ['runner.mjs', 'verify-both.mjs'])
  assert.deepEqual(combined.transitive, [])

  for (let i = 0; i < 65; i++) put('tests/' + i + '.js', "import '../src/background.mjs'")
  const capped = analyze(temp, ['src/background.mjs'])
  assert.equal(check(capped).size, 60)
  assert.equal(capped.direct.length, 60)
} finally {
  rmSync(temp, { recursive: true, force: true })
}

const repo = import.meta.dirname
const planReaders = readdirSync(repo).filter(file =>
  /^verify-.*\.mjs$/.test(file) && readFileSync(join(repo, file), 'utf8').includes('src/plans.mjs')
)
const missing = []
function expectReaders(targets, expected) {
  const found = check(analyze(repo, targets))
  for (const file of new Set(expected)) {
    if (!found.has(file)) missing.push(`${targets.join(', ')} → ${file}`)
  }
}
expectReaders(['src/plans.mjs'], [...planReaders, 'src/team.mjs', 'verify-partial.mjs'])
expectReaders(['src/build.mjs', 'src/scheduler.mjs'], [
  'verify-seven.mjs', 'verify-collaboration.mjs', 'verify-service.mjs', 'verify-native-plan.mjs'
])
assert.deepEqual(missing, [], '影响分析漏召回的文件')
