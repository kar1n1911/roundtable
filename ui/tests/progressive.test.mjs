import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { goal, longFilePatch, patch, plan, report, tasks } from './fixtures/large-plan.mjs'

// The plugin tests of `node --test` also run in checkouts without `npm ci`.
const esbuild = await import('esbuild').catch(() => null)
const skip = !esbuild && 'needs npm ci'

/** The hooks of the app need a browser. These answer as a wide window with an open room. */
const studio = `
  const state = { locale: 'zh', room: 'main', submitting: new Set() }
  const snapshot = { room: 'main', online: true, metadata: {} }
  export const useStudio = () => ({ bridge: { capabilities: {} }, store: { state: { snapshot } } })
  export const useStudioState = (select) => select(state)
  export const useSnapshot = () => snapshot
  export const useMediaQuery = () => true
  export const useRoomForm = (key, value) => [value, () => {}]`

async function load() {
  const { outputFiles } = await esbuild.build({
    stdin: {
      contents: `
        import { createElement } from 'react'
        import { renderToStaticMarkup } from 'react-dom/server.edge'
        import { DiffViewer } from './components/DiffViewer'
        import { LongMarkdown, Markdown } from './components/Markdown'
        import { BlockedGate } from './features/plan/BlockedGate'
        import { PlanGoal } from './features/plan/PlanGoal'
        import { PlanTasks } from './features/plan/PlanTasks'
        const parts = { BlockedGate, DiffViewer, LongMarkdown, Markdown, PlanGoal, PlanTasks }
        export const render = (name, props) => renderToStaticMarkup(createElement(parts[name], props))
        export { parseUnifiedDiff } from './components/diff-parser'
        export * from './components/markdown-index'
        export { parseMarkdown } from './components/markdown-parser'
        export * from './components/progressive-rules'
        export { splitLines } from './components/split-diff'
        export * from './components/step-preview'
        export { splitSteps } from './components/step-text'
        export { setActiveLocale } from './i18n'
        export { engineText } from './state/errors'
        export { readPlan } from './state/room-views'`,
      resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'studio',
        setup(build) {
          build.onResolve({ filter: /app\/studio$/ }, () => ({ path: 'studio', namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: studio }))
        },
      },
    ],
    write: false,
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
}
const ui = esbuild ? await load() : {}

const count = (text, pattern) => text.match(pattern)?.length ?? 0
const planView = () => ui.readPlan({ metadata: { plan } })
const renderTasks = (target = null, view = planView()) =>
  ui.render('PlanTasks', { plan: view, target, onShowTask() {} })
const cards = (markup) => count(markup, /id="plan-task-/g)
const renderDiff = (text) => ui.render('DiffViewer', { diff: { branch: 'b', patch: text, files: [] }, projectPath: null })

test('batches only grow, in whole steps, up to the end', { skip }, () => {
  const rule = { first: 6, step: 6 }
  assert.deepEqual([0, 6, 7, 12, 13, 23].map((needed) => ui.countFor(needed, 23, rule)), [6, 6, 12, 12, 18, 23])
  assert.deepEqual([ui.nextCount(6, 23, rule), ui.nextCount(18, 23, rule), ui.countFor(0, 4, rule)], [12, 23, 4])
})

test('the page starts with six folded cards and the whole graph', { skip }, () => {
  const markup = renderTasks()
  assert.equal(cards(markup), 6)
  assert.equal(count(markup, /class="graph-node/g), tasks.length)
  assert.equal(count(markup, /查看要求/g), 6)
  assert.doesNotMatch(markup, /行为符合要求/)
  assert.match(markup, /<button[^>]*>继续加载（剩余 17）<\/button>/)
})

test('a task beyond the first batch is mounted and opened at once', { skip }, () => {
  const last = renderTasks({ id: 'task-23', seq: 1 })
  assert.equal(cards(last), 23)
  assert.match(last, /id="plan-task-task-23"/)
  assert.doesNotMatch(last, /继续加载/)
  const finished = renderTasks({ id: 'task-8', seq: 1 })
  assert.equal(cards(finished), 12)
  assert.equal(count(finished, /<details open=""/g), 1)
  assert.match(finished, /行为符合要求/)
  // An unknown task changes nothing.
  assert.equal(cards(renderTasks({ id: 'gone', seq: 1 })), 6)
})

test('a long goal starts with its beginning', { skip }, () => {
  assert.ok(goal.length >= 14000)
  const blocks = ui.splitSteps(goal)
  assert.ok(ui.isLongText(blocks))
  assert.equal(ui.previewSteps(blocks).length, 12)
  const markup = ui.render('PlanGoal', { goal })
  assert.equal(count(markup, /class="step-row"/g), 12)
  assert.match(markup, /显示全部/)
  const prose = ui.previewSteps(ui.splitSteps('长'.repeat(1201)))
  assert.deepEqual(prose, [{ kind: 'text', text: `${'长'.repeat(1200)}…` }])
  assert.equal(ui.isLongText(ui.splitSteps('长'.repeat(1200))), false)
  assert.match(ui.render('PlanGoal', { goal: '一句话' }), /^<h2/)
})

test('all files are listed and one of a readable length is open', { skip }, () => {
  assert.ok(patch.length > 165_000, String(patch.length))
  const markup = renderDiff(patch)
  assert.equal(count(markup, /<details/g), 30)
  assert.equal(count(markup, /class="chip hover/g), 30)
  assert.equal(count(markup, /<table/g), 1)
  assert.match(markup, /<details id="diff:src\/File2\.cs"[^>]* open=""/)
  const files = ui.parseUnifiedDiff(patch)
  assert.equal(ui.firstOpenFile(files.slice(0, 1)), 'src/File1.cs')
  assert.equal(ui.firstOpenFile([]), undefined)
})

test('a very long file starts with 240 rows and can be read to the end', { skip }, () => {
  const markup = renderDiff(longFilePatch)
  assert.equal(count(markup, /<tr/g), 240 + 1)
  const [file] = ui.parseUnifiedDiff(longFilePatch)
  const rows = ui.splitLines(file.lines)
  const groups = ui.groupRows(rows)
  // Every change keeps its two sides, because rows are paired first.
  assert.ok(rows.slice(1).every((row) => row.left && row.right))
  assert.ok(groups.slice(0, -1).every((group) => group.length === 80))
  assert.deepEqual(groups.flat(), rows)
  assert.match(markup, new RegExp(`剩余 ${rows.length - 240}）`))
})

test('a long document starts with 40 blocks, a short one is whole', { skip }, () => {
  const blocks = ui.parseMarkdown(report)
  assert.equal(blocks.length, 500)
  const start = ui.render('LongMarkdown', { source: report })
  assert.equal(count(start, /<h2>/g), 8)
  assert.match(start, /剩余 460/)
  const short = ui.render('LongMarkdown', { source: '# 标题\n\n正文' })
  assert.doesNotMatch(short, /继续加载/)
  assert.equal(count(ui.render('Markdown', { source: report }), /<h2>/g), 100)
})

test('sections are found before they are mounted', { skip }, () => {
  const index = ui.indexHeadings(ui.parseMarkdown(report))
  assert.deepEqual(ui.findHeading(index, '第 100 节', 0), { block: 495, heading: 198 })
  assert.deepEqual(ui.findHeading(index, '### **验证**', 2), { block: 13, heading: 5 })
  assert.equal(ui.findHeading(index, '验证', 999).heading, 199)
  assert.equal(ui.findHeading(index, '没有这一节', 0), undefined)
  assert.deepEqual([0, 1, 2].map((at) => ui.occurrenceOf(['验证', '1. 其他', '## 验证'], at)), [0, 0, 1])
  const target = { heading: '第 50 节', occurrence: 0, seq: 1 }
  const markup = ui.render('LongMarkdown', { source: report, target })
  assert.match(markup, /50\. 第 50 节/)
  assert.match(markup, /剩余 220/)
  // A heading that is not in the index needs the whole text before it counts as missing.
  const missing = ui.render('LongMarkdown', { source: report, target: { ...target, heading: '没有' } })
  assert.doesNotMatch(missing, /继续加载/)
})

test('the recovery card says what resuming and repeating cover', { skip }, () => {
  const gate = (view) => ui.render('BlockedGate', { plan: view, repo: '/repo', onShowTask() {} })
  assert.match(gate(planView()), /旧工作树中未确认的文件会另行保存.*继续执行/)
  const blocked = { ...plan, tasks: [{ id: 'task-22', state: 'blocked', attempts: [] }] }
  const markup = gate(ui.readPlan({ metadata: { plan: blocked } }))
  assert.match(markup, /重试时，成员可以读取.*只修改未通过的内容/)
})

test('new engine errors are translated', { skip }, () => {
  ui.setActiveLocale('en')
  try {
    const errors = {
      交付分支已变化: 'The delivery branch has changed',
      交付分支正被其他工作树使用: 'Another worktree is using the delivery branch',
      无法保留原工作树: 'The old worktree could not be set aside',
      '交付工作树多次被改动，已停止': 'The delivery worktree was changed repeatedly, so the plan stopped',
      复核者改动了项目副本: 'The reviewer changed the project copy',
      提交内容与固定稿不符: 'The commit does not match the reviewed draft',
    }
    for (const [chinese, english] of Object.entries(errors)) assert.equal(ui.engineText(chinese), english)
  } finally {
    ui.setActiveLocale('zh')
  }
})
