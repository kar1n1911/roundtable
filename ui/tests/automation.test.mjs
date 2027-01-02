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
        export { createStudio } from './app/create-studio'
        export * from './features/automation/automation-controls'
        export * from './features/automation/automation-text'
        export { draftPlanFrom } from './features/convergence/plan-handoff'
        export { retryBlockedTasks, rewritePlan, triedText } from './features/plan/plan-recovery'
        export { setActiveLocale } from './i18n'
        export { readAutomation } from './state/automation'
        export { StudioController } from './state/controller'
        export { splitFailure } from './state/failure'
        export { isPlanning, readPlan, roomStatus } from './state/room-views'
        export { StudioStore } from './state/store'`,
      resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    write: false,
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
}
const ui = esbuild ? await load() : {}

// The provider check listens for the window to come back to the front.
globalThis.window = new EventTarget()

const halted = {
  version: 4,
  status: 'stopped',
  specHash: 'abc',
  branch: { name: 'roundtable/x', commit: 'c', state: 'building', target: 'main' },
  tasks: [{ id: 'a', state: 'integrated' }, { id: 'b', state: 'interrupted', attempt: 1 }],
  spec: { tasks: [{ id: 'a' }, { id: 'b' }] },
}
const planOf = (plan) => ui.readPlan({ metadata: { plan } })
const viewOf = (automation) => ui.readAutomation({ metadata: { automation } })

/** A room whose engine keeps the two preferences and records every change. */
async function open(automation = {}) {
  const sent = []
  const prefs = { enabled: false, allowAutoApprove: false, ...automation }
  const snapshot = () => ({
    room: 'shop', online: true, project: { name: 'shop', path: '/w/shop' }, peers: [{ who: 'claude', paused: false }],
    events: [], tasks: [], metadata: { automation: { ...prefs } },
  })
  const bridge = {
    capabilities: {},
    async request(method, params) {
      if (method === 'studio.rooms') return { current: 'shop', rooms: [] }
      if (method === 'control.runs') return { runs: [] }
      const { payload } = params
      if (payload && payload.action !== 'read') sent.push(payload)
      if (payload?.action === 'set_auto_mode') {
        prefs.enabled = payload.enabled ?? prefs.enabled
        prefs.allowAutoApprove = payload.allow_auto_approve ?? prefs.allowAutoApprove
      }
      return snapshot()
    },
  }
  const store = new ui.StudioStore()
  const studio = ui.createStudio(bridge, store, new ui.StudioController(bridge, store))
  await studio.controller.refresh()
  return { sent, store, studio, view: () => ui.readAutomation(store.state.snapshot) }
}

test('the switch changes only the room', { skip }, async () => {
  const { sent, studio, view } = await open()
  await ui.setAutoMode(studio, true)
  assert.deepEqual(sent, [{ action: 'set_auto_mode', room: 'shop', enabled: true }])
  assert.deepEqual([view().enabled, view().allowAutoApprove], [true, false])
  await ui.setAutoMode(studio, false)
  assert.equal(view().enabled, false)
})

test('only giving up the approval asks first', { skip }, async () => {
  const { sent, store, studio, view } = await open()
  await ui.requestAutoApprove(studio, true)
  assert.deepEqual(sent, [])
  assert.equal(store.state.confirmation.tone, 'danger')
  assert.match(store.state.confirmation.message, /本机权限/)
  await store.state.confirmation.onConfirm()
  assert.deepEqual(sent, [{ action: 'set_auto_mode', room: 'shop', allow_auto_approve: true }])
  assert.deepEqual([view().enabled, view().allowAutoApprove], [false, true])
  store.update({ confirmation: null })
  await ui.requestAutoApprove(studio, false)
  assert.equal(store.state.confirmation, null)
  assert.equal(view().allowAutoApprove, false)
})

for (const auto of [false, true]) {
  test(`plan commands carry auto: ${auto}`, { skip }, async () => {
    const { sent, studio } = await open({ enabled: auto })
    await ui.approvePlan(studio, 'shop', '/w/shop', planOf(halted))
    await ui.retryBlockedTasks(studio, 'shop')
    await ui.rewritePlan(studio, 'shop', '/w/shop')
    assert.deepEqual(sent.map(({ action }) => action), ['approve', 'decide_blocked_task', 'revise_draft'])
    assert.deepEqual(sent.map((payload) => payload.auto), [auto, auto, auto])
    // Resuming sends the version and hash the engine already knows.
    assert.deepEqual([sent[0].version, sent[0].spec_hash], [4, 'abc'])
  })
}

test('a plan from a result names its run', { skip }, async () => {
  const { sent, studio } = await open({ enabled: true })
  const run = {
    runId: 'run-7',
    charter: { spec: { goal: '加导出' } },
    delivery: { status: { executiveSummary: '用 CSV', unifiedMarkdown: '# 方案' } },
  }
  ui.draftPlanFrom(studio, run, '/w/shop')
  while (!sent.length) await new Promise((resolve) => setTimeout(resolve))
  assert.equal(sent[0].action, 'generate_draft')
  assert.equal(sent[0].source_run_id, 'run-7')
  assert.equal(sent[0].auto, true)
})

test('which halted plans can resume', { skip }, () => {
  const resumable = (changes) => ui.canResume(planOf({ ...halted, ...changes }))
  assert.equal(resumable({}), true)
  // A failed test run before the first task blocks the plan without blocking a task.
  assert.equal(resumable({ status: 'blocked', tasks: [] }), true)
  assert.equal(resumable({ status: 'blocked', tasks: [{ id: 'a', state: 'blocked' }] }), false)
  assert.equal(resumable({ specHash: '' }), false)
  assert.equal(resumable({ branch: null }), false)
  // The studio keeps a way back to a plan that stopped halfway.
  assert.equal(ui.isHalfway(planOf(halted)), true)
  assert.equal(ui.isHalfway(planOf({ ...halted, branch: null })), false)
  for (const status of ['draft', 'running', 'failed', 'done']) assert.equal(resumable({ status }), false, status)
})

test('a missing or broken record reads as off', { skip }, () => {
  for (const automation of [undefined, null, 'on', { enabled: 1, draftReview: { verdict: 'MAYBE' }, log: [1] }]) {
    const view = viewOf(automation)
    assert.deepEqual([view.enabled, view.allowAutoApprove, view.draftReview, view.approval, view.log], [false, false, null, null, []])
  }
})

test('the review of the draft is read', { skip }, () => {
  const draftReview = { author: 'claude', reviewer: 'codex', model: 'gpt-x', verdict: 'OK_WITH_NOTES', notes: '补一个测试', sensitive: true, specHash: 'abc' }
  const { draftReview: review } = viewOf({ draftReview })
  assert.deepEqual(review, { reviewer: 'codex', model: 'gpt-x', verdict: 'OK_WITH_NOTES', notes: '补一个测试', sensitive: true, specHash: 'abc' })
})

test('progress fits in one line', { skip }, () => {
  ui.setActiveLocale('zh')
  const running = { state: 'running', taskId: 'one', attempt: 2, attemptLimit: 4, repairsUsed: 3, repairLimit: 8, callsUsed: 12 }
  assert.equal(ui.statusLine(viewOf({ ...running, phase: 'repairing' })), '自动修复 1/3 · one · 返工 3/8 · 调用 12 次')
  assert.equal(ui.statusLine(viewOf({ state: 'planning', phase: 'draft_review', callsUsed: 1 })), '正在独立审稿 · 调用 1 次')
  assert.equal(ui.statusLine(viewOf({ ...running, state: 'awaiting_user', phase: 'blocked' })), '返工 3/8 · 调用 12 次')
  assert.equal(ui.statusLine(viewOf({ state: 'idle' })), '')
})

test('the log reads as text', { skip }, () => {
  ui.setActiveLocale('zh')
  assert.equal(ui.logText('one 第 2 稿 Test'), 'one 第 2 稿：测试未通过')
  assert.equal(ui.logText('codex [OK_WITH_NOTES] 补一个\n测试'), 'codex：通过并附建议 · 补一个\n测试')
  assert.equal(ui.logText('别的记录'), '别的记录')
  ui.setActiveLocale('en')
  assert.equal(ui.logText('one 第 2 稿 Review'), 'one, attempt 2: Review did not pass')
  assert.equal(ui.logText('没有独立模型，需人工批准'), 'No independent model for a review, so you have to approve')
  ui.setActiveLocale('zh')
  assert.equal(ui.approvalText(viewOf({ approval: { by: 'user' } })), '由你批准')
  assert.match(ui.approvalText(viewOf({ approval: { by: 'auto', reviewer: 'codex' } })), /^自动批准 · codex/)
})

test('attempts and suggestions of a task are read', { skip }, () => {
  const attempts = [
    { attempt: 1, state: 'failed', kind: 'test', error: 'npm 测试未通过\nlog', calls: 1, elapsedMs: 900, digest: 'd', fingerprint: 'f' },
    { attempt: 2, state: 'failed', kind: 'review', error: '复核未通过', calls: 2, elapsedMs: 1800 },
  ]
  const plan = planOf({ ...halted, status: 'blocked', tasks: [{ id: 'a', state: 'blocked', attempt: 2, attempts, notes: ['命名'] }] })
  const progress = plan.progress.get('a')
  assert.deepEqual(progress.attempts.map(({ attempt, kind, calls }) => [attempt, kind, calls]), [[1, 'test', 1], [2, 'review', 2]])
  assert.deepEqual(progress.notes, ['命名'])
  assert.equal(ui.triedText(plan, viewOf({ repairsUsed: 1, repairLimit: 8 })), '已尝试 2 稿，本计划返工 1/8 次。')
  assert.equal(ui.taskStateLabel({ state: 'working', attempt: 2 }), '修复中 · 第 2 稿')
  assert.equal(ui.taskStateLabel({ state: 'waiting_dependency', attempt: 0 }), '等待前置')
  // Data of 1.x has neither.
  assert.deepEqual(planOf({ tasks: [{ id: 'a', attempts: 3 }] }).progress.get('a').attempts, [])
})

test('a draft on its way to automatic approval does not wait for the user', { skip }, () => {
  const snapshot = (state) => ({ metadata: { plan: { ...halted, status: 'draft' }, automation: { state } } })
  assert.equal(ui.isPlanning(snapshot('planning')), true)
  assert.equal(ui.roomStatus(snapshot('planning')), 'planning')
  assert.equal(ui.roomStatus(snapshot('awaiting_user')), 'draft')
})

test('long logs are folded', { skip }, () => {
  assert.deepEqual(ui.splitFailure('没有交付修改'), { summary: '没有交付修改', log: '' })
  const log = Array.from({ length: 30 }, (_, line) => `line ${line}`).join('\n')
  assert.deepEqual(ui.splitFailure(`npm 测试未通过\n${log}`), { summary: 'npm 测试未通过', log })
  const line = 'x'.repeat(900)
  assert.equal(ui.splitFailure(line).log, line)
})
