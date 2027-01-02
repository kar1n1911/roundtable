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
        export { needsRecovery as runNeedsRecovery, unpassedItems } from './features/convergence/run-view'
        export { revisedTitle } from './features/convergence/stage-target'
        export * from './features/plan/plan-recovery'
        export { setActiveLocale } from './i18n'
        export { StudioController } from './state/controller'
        export { readPlan } from './state/room-views'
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

const task = (id, deps = []) => ({ id, title: id, deps })
const blocked = {
  version: 1,
  status: 'blocked',
  tasks: [
    { id: 'a', state: 'blocked', error: '测试失败', awaitingDecision: true },
    { id: 'b', state: 'blocked', awaitingDecision: true },
  ],
  spec: { tasks: [task('a'), task('b'), task('c', ['a'])] },
}
const planOf = (plan) => ui.readPlan({ metadata: { plan } })

const item = (name, phase, verdict) => ({
  meta: { name },
  spec: { title: name },
  status: { phase, attempts: verdict ? [{ review: { verdict } }] : [] },
})
const runOf = (phase, workItems, extra) => ({
  runId: 'sample',
  running: false,
  charter: { meta: { name: 'goal' }, status: { phase } },
  workItems,
  ...extra,
})

/** A room with a blocked plan whose engine records every change. */
async function open() {
  const engine = { sent: [], isFailing: false }
  const snapshot = { room: 'shop', online: true, project: { name: 'shop', path: '/w/shop' }, peers: [], events: [], tasks: [], metadata: { plan: blocked } }
  const bridge = {
    capabilities: {},
    async request(method, params) {
      if (method === 'studio.rooms') return { current: 'shop', rooms: [{ room: 'shop', project: snapshot.project }] }
      if (method === 'control.runs') return { runs: [] }
      if (method === 'control.snapshot') return runOf('Completed', [])
      if (method === 'control.project_brief') return null
      const isChange = method === 'control.revise_stage' || (method === 'studio.command' && params.domain === 'plan')
      if (isChange) engine.sent.push(method === 'studio.command' ? params.payload : params)
      if (isChange && engine.isFailing) throw new Error('拒绝')
      return method === 'control.revise_stage' ? runOf('Completed', []) : structuredClone(snapshot)
    },
  }
  const store = new ui.StudioStore()
  const studio = ui.createStudio(bridge, store, new ui.StudioController(bridge, store))
  await studio.controller.refresh()
  return { engine, store, studio }
}

for (const note of ['', '保留接口']) {
  const name = note ? 'with a note' : 'without a note'

  test(`a blocked plan goes on ${name}`, { skip }, async () => {
    const { engine, store, studio } = await open()
    if (note) store.setForm('shop', ui.BLOCKED_NOTE, ` ${note} `)
    await ui.retryBlockedTasks(studio, 'shop')
    assert.deepEqual(engine.sent, [{ action: 'decide_blocked_task', room: 'shop', task_id: '*', choice: 'retry', note, auto: false }])
    assert.equal(store.form('shop', ui.BLOCKED_NOTE), undefined)
  })

  test(`a blocked plan is rewritten ${name}`, { skip }, async () => {
    const { engine, store, studio } = await open()
    if (note) store.setForm('shop', ui.BLOCKED_NOTE, note)
    await ui.rewritePlan(studio, 'shop', '/w/shop')
    assert.deepEqual(engine.sent, [{ action: 'revise_draft', room: 'shop', repo: '/w/shop', change: note, auto: false }])
    assert.equal(store.form('shop', ui.BLOCKED_NOTE), undefined)
  })

  test(`a contested run is recovered ${name}`, { skip }, async () => {
    const { engine, studio } = await open()
    const run = runOf('Completed', [item('wi-1', 'Integrated', 'DISPUTE')])
    await studio.convergence.recover(run, 'unpassed', note)
    await studio.convergence.recover(run, 'charter', note)
    const common = { room: 'shop', runId: 'sample', instruction: note }
    assert.deepEqual(engine.sent, [
      { ...common, targetKind: 'unpassed', targetId: 'work_items' },
      { ...common, targetKind: 'charter', targetId: 'goal' },
    ])
  })
}

test('a refused note is kept', { skip }, async () => {
  const { engine, store, studio } = await open()
  store.setForm('shop', ui.BLOCKED_NOTE, '保留接口')
  engine.isFailing = true
  await assert.rejects(ui.retryBlockedTasks(studio, 'shop'))
  await assert.rejects(ui.rewritePlan(studio, 'shop', '/w/shop'))
  assert.equal(store.form('shop', ui.BLOCKED_NOTE), '保留接口')
})

test('only a blocked task that nothing needs can be dropped', { skip }, () => {
  const plan = planOf(blocked)
  assert.deepEqual(ui.blockedTasks(plan), ['a', 'b'])
  assert.equal(ui.blockedReason(plan), '测试失败')
  assert.deepEqual(['a', 'b', 'c'].map((id) => ui.canDrop(plan, id)), [false, true, false])
  // Turning automatic mode off can stop a plan that already has a blocked task.
  assert.equal(ui.canDrop(planOf({ ...blocked, status: 'stopped' }), 'b'), true)
  assert.equal(ui.canDrop(planOf({ ...blocked, status: 'running' }), 'b'), false)
  const statuses = ['blocked', 'failed', 'stopped', 'draft', 'running', 'done']
  const recoverable = statuses.filter((status) => ui.needsRecovery(planOf({ version: 1, status })))
  assert.deepEqual(recoverable, ['blocked', 'failed', 'stopped'])
})

test('a finished run offers recovery when something did not pass', { skip }, () => {
  const items = [item('ok', 'Integrated', 'OK'), item('unreviewed', 'Integrated'), item('no', 'Integrated', 'DISPUTE'), item('open', 'Open')]
  assert.deepEqual(ui.unpassedItems(runOf('Completed', items)), ['no', 'open'])
  assert.equal(ui.runNeedsRecovery(runOf('Completed', items)), true)
  assert.equal(ui.runNeedsRecovery(runOf('Completed', items.slice(0, 2))), false)
  assert.equal(ui.runNeedsRecovery(runOf('Failed', [])), true)
  assert.equal(ui.runNeedsRecovery(runOf('ExecutingWork', items, { running: true })), false)
})

test('a revision names what it changed', { skip }, () => {
  const title = (revisedTarget) => ui.revisedTitle(runOf('Completed', [item('wi-2', 'Integrated')], { revisedTarget }))
  ui.setActiveLocale('zh')
  assert.equal(title('unpassed:work_items'), '未通过项')
  assert.equal(title('charter:goal'), '整套方案')
  assert.equal(title('work_item:wi-2'), 'wi-2 · wi-2')
  assert.equal(title(null), '')
})
