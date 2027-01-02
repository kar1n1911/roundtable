import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// The plugin tests of `node --test` also run in checkouts without `npm ci`.
const esbuild = await import('esbuild').catch(() => null)
const skip = !esbuild && 'needs npm ci'

async function load() {
  const { outputFiles } = await esbuild.build({
    stdin: {
      contents: `
        import { createElement } from 'react'
        import { renderToStaticMarkup } from 'react-dom/server.edge'
        import { Attempt, TaskAttempts } from './features/plan/TaskAttempts'
        import { WorkloadLine } from './features/plan/WorkloadLine'
        export const renderLine = (plan) => renderToStaticMarkup(createElement(WorkloadLine, { plan }))
        export const renderAttempt = (attempt) => renderToStaticMarkup(createElement(Attempt, { attempt }))
        export const renderAttempts = (progress) => renderToStaticMarkup(createElement(TaskAttempts, { progress }))
        export { setActiveLocale } from './i18n'
        export { engineText } from './state/errors'
        export { attemptWorkText, workloadText } from './state/plan-workload'
        export { readPlan, readStudy } from './state/room-views'`,
      resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    write: false,
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
}
const ui = esbuild ? await load() : {}

const planOf = (plan) => ui.readPlan({ metadata: { plan } })
function inEnglish(check) {
  ui.setActiveLocale('en')
  try {
    check()
  } finally {
    ui.setActiveLocale('zh')
  }
}

// WorkloadTests.swift uses the same data and expects the same texts.
const workload = [
  { who: 'agy', drafted: 0, implemented: 0, reviewed: 12, share: 21 },
  { who: 'codex', drafted: 0, implemented: 16, reviewed: 0, share: 44 },
  { who: 'claude', drafted: 1, implemented: 7, reviewed: 11, share: 35 },
]
const implement = { who: 'codex', model: 'm', account: 'codex/*', kind: 'implement', calls: 1, elapsedMs: 61000, load: 1184 }
const review = { who: 'claude', model: 'm', account: 'claude/*', kind: 'review', calls: 1, elapsedMs: 24000, load: 496 }
const WORK = [
  ['reviewed', [implement, { ...review, verdict: 'OK' }], 'codex 实现 · claude 复核', 'codex implemented · claude reviewed'],
  ['checks failed', [implement], 'codex 实现 · 未到复核', 'codex implemented · not reviewed yet'],
  [
    'another reviewer',
    [implement, { ...review, who: 'agy' }, { ...review, verdict: 'DISPUTE' }],
    'codex 实现 · agy 复核未完成 · claude 复核',
    'codex implemented · agy did not finish the review · claude reviewed',
  ],
  ['review only', [{ ...review, verdict: 'OK_WITH_NOTES' }], 'claude 复核', 'claude reviewed'],
  ['old record', undefined, '', ''],
]
const attemptOf = (work) =>
  planOf({ tasks: [{ id: 'a', attempts: [{ attempt: 1, state: 'failed', kind: 'test', work }] }] }).progress.get('a')

test('the split is sorted by share and leaves out empty parts', { skip }, () => {
  const plan = planOf({ status: 'running', workload })
  assert.deepEqual(plan.workload.map(({ who }) => who), ['codex', 'claude', 'agy'])
  const line = ui.workloadText(plan.status, plan.workload)
  assert.equal(line.label, '分工')
  assert.equal(line.text, 'codex 实现 16 · claude 起草 1、实现 7、复核 11 · agy 复核 12')
  assert.equal(line.hint, '按任务大小和调用次数估算的工作量占比，不是账号额度\ncodex 44% · claude 35% · agy 21%')
  inEnglish(() => {
    const english = ui.workloadText(plan.status, plan.workload)
    assert.equal(english.label, 'Work split')
    assert.equal(english.text, 'codex implements 16 · claude drafts 1, implements 7, reviews 11 · agy reviews 12')
    assert.match(english.hint, /not account quota/)
  })
})

test('only a draft shows a planned split', { skip }, () => {
  const labelOf = (status) => ui.workloadText(status, planOf({ workload }).workload).label
  assert.equal(labelOf('draft'), '预计分工')
  for (const status of ['running', 'blocked', 'done', 'stopped']) assert.equal(labelOf(status), '分工')
  inEnglish(() => assert.equal(labelOf('draft'), 'Planned split'))
})

test('the line needs two members with work', { skip }, () => {
  const markup = ui.renderLine(planOf({ status: 'draft', workload }))
  assert.match(markup, /预计分工.*codex 实现 16/)
  assert.match(markup, /title="[^"]*codex 44%/)
  const idle = { who: 'agy', drafted: 0, implemented: 0, reviewed: 0, share: 0 }
  const hidden = [undefined, null, 'x', [], [workload[1]], [workload[1], idle], [workload[1], { implemented: 3 }]]
  for (const value of hidden) assert.equal(ui.renderLine(planOf({ status: 'running', workload: value })), '')
})

test('members with equal shares keep the order of the engine', { skip }, () => {
  const equal = ['c', 'a', 'b'].map((who) => ({ who, implemented: 1, share: 33 }))
  assert.equal(ui.workloadText('running', planOf({ workload: equal }).workload).text, 'c 实现 1 · a 实现 1 · b 实现 1')
})

test('each attempt names who really worked on it', { skip }, () => {
  for (const [name, work, chinese, english] of WORK) {
    const progress = attemptOf(work)
    assert.equal(ui.attemptWorkText(progress.attempts[0].work), chinese, name)
    assert.equal(ui.renderAttempt(progress.attempts[0]).includes(chinese || '实现'), chinese !== '', name)
    inEnglish(() => assert.equal(ui.attemptWorkText(progress.attempts[0].work), english, name))
  }
})

test('a member that was asked again is named once', { skip }, () => {
  const [attempt] = attemptOf([implement, implement, review, { ...review, verdict: 'OK' }]).attempts
  assert.equal(ui.attemptWorkText(attempt.work), 'codex 实现 · claude 复核')
  const [unfinished] = attemptOf([implement, review, review]).attempts
  assert.equal(ui.attemptWorkText(unfinished.work), 'codex 实现 · claude 复核未完成')
})

test('a single draft that passed stays hidden', { skip }, () => {
  const passed = { attempt: 1, state: 'integrated', work: WORK[0][1] }
  const progress = planOf({ tasks: [{ id: 'a', attempts: [passed] }] }).progress.get('a')
  assert.equal(ui.renderAttempts(progress), '')
})

test('notes about the size of tasks are translated', { skip }, () => {
  inEnglish(() => {
    assert.equal(ui.engineText('T5 较大，涉及 7 个文件'), 'T5 is large and covers 7 files')
    assert.equal(ui.engineText('小任务过多：a、b'), 'Too many small tasks: a, b')
    assert.equal(ui.engineText('已调整任务粒度'), 'Adjusted the size of the tasks')
  })
})

test('the reasons of a failed seat are readable in both languages', { skip }, () => {
  const reasons = {
    '没有交出终稿，只返回了过程说明': 'No final text, only notes about the process',
    '读取文件的请求被拒绝，没有交出终稿': 'A request to read files was denied, so there is no final text',
    '命令请求被拒绝，没有交出终稿': 'A request to run a command was denied, so there is no final text',
    '工具请求被拒绝，没有交出终稿': 'A request to use a tool was denied, so there is no final text',
  }
  for (const [reason, english] of Object.entries(reasons)) {
    const study = { phase: 'answer', seats: [{ who: 'agy', state: 'failed', reason }] }
    const [seat] = ui.readStudy({ metadata: { study } }).seats
    assert.equal(seat.needsRetry, true)
    assert.equal(ui.engineText(seat.reason), reason)
    inEnglish(() => assert.equal(ui.engineText(seat.reason), english))
  }
})
