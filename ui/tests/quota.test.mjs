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
        export { statusBarSummary, summarizeRoom } from '../../hosts/orca/sidebar-panel'
        export { NODE_LABELS, phaseTone } from './features/convergence/convergence-labels'
        export { layoutFlow } from './features/convergence/flow-layout'
        export { isRunActive, needsRecovery as runNeedsRecovery } from './features/convergence/run-view'
        export { planObstacle } from './features/convergence/plan-handoff'
        export { memberStatus } from './features/members/member-info'
        export * from './features/quota/quota-text'
        export { replacementsFor } from './features/quota/replacements'
        export { replacingPlan, replacingRun } from './features/quota/replacing'
        export { setActiveLocale } from './i18n'
        export { StudioController } from './state/controller'
        export { engineText } from './state/errors'
        export * from './state/quota'
        export { isRoomBusy, isStudying, readPlan, readStudy, roomStatus } from './state/room-views'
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

const MINUTE = 60_000
const clock = (ms) => new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const noon = new Date().setHours(12, 0, 0, 0)

const wait = (changes = {}) => ({
  id: 'w1', room: 'shop', kind: 'plan', target: '4', stage: 'implementing', taskId: 'api', who: 'codex',
  quotaKey: 'codex/*', window: 'five_hour', resetAtMs: noon, source: 'header', billing: false,
  resumeAtMs: noon + MINUTE, state: 'waiting', reason: '', kept: [], waits: 1, firstWaitMs: 1, ...changes,
})
const plan = (status, changes = {}) => ({ version: 4, status, specHash: 'abc', spec: { tasks: [{ id: 'api' }] }, tasks: [], ...changes })
const peer = (who, changes = {}) => ({ who, runtime: who, paused: false, excluded: false, health: 'ok', ...changes })
const room = (metadata, peers = []) => ({
  room: 'shop', online: true, project: { name: 'shop', path: '/w/shop' }, peers, events: [], tasks: [], metadata,
})
const waiting = { waitId: 'w1', who: 'codex', stage: 'work', since: '', resetAtMs: null }
const run = (changes = {}) => ({
  runId: 'r1', running: false, charter: { meta: { name: 'goal' }, status: { phase: 'ExecutingWork' } }, proposals: [], nodes: [],
  rfc: { meta: { name: 'rfc' }, status: { phase: 'Ratified' } },
  workItems: [{ meta: { name: 'wi-1' }, spec: { deps: [] }, status: { phase: 'PeerReview', attempts: [], consults: [] } }],
  delivery: { meta: { name: 'delivery' }, status: { phase: 'Pending' } }, events: [], ...changes,
})

test('records are read leniently, and older engines have none', { skip }, () => {
  assert.deepEqual(ui.waitsOf(room({})), [])
  assert.deepEqual(ui.waitsOf(room({ quotaWaits: [{ id: 'x', kind: 'other' }, null, { kind: 'plan' }] })), [])
  assert.deepEqual(ui.waitsOf(room({ quotaWaits: [wait()] })), [wait()])
  const [sparse] = ui.waitsOf(room({ quotaWaits: [{ id: 'x', kind: 'draft', state: 'later' }] }))
  assert.equal(sparse.state, 'needs_user')
  assert.deepEqual([sparse.resetAtMs, sparse.kept, sparse.taskId], [null, [], null])
  assert.equal(ui.autoResume(room({})), null)
  assert.equal(ui.autoResume(room({ autoResumeQuota: false })), false)
})

test('a wait belongs to exactly the work it names', { skip }, () => {
  const snapshot = room({ quotaWaits: [wait(), wait({ id: 's', kind: 'study', target: 'round' }), wait({ id: 'c', kind: 'converge', target: 'r1' })] })
  assert.equal(ui.planWait(snapshot, plan('stopped')).id, 'w1')
  for (const other of [null, plan('stopped', { version: 5 }), plan('running'), plan('done')]) assert.equal(ui.planWait(snapshot, other), null)
  assert.equal(ui.planWait(room({ quotaWaits: [wait({ kind: 'draft', target: '5' })] }), plan('done')).kind, 'draft')
  assert.equal(ui.studyWait(snapshot, 'round').id, 's')
  assert.equal(ui.studyWait(snapshot, 'other'), null)
  assert.equal(ui.runWait(snapshot, run()), null)
  // A run that waits again has a new ID before the room reports it.
  assert.equal(ui.runWait(snapshot, run({ waiting })).id, 'c')
})

test('the line says when the work goes on, or that the user has to', { skip }, () => {
  const line = (changes, auto = true) => ui.waitLine(wait(changes), auto, noon - 60 * MINUTE)
  assert.equal(ui.waitTitle(wait()), 'codex 额度已用完')
  assert.equal(line(), `约 ${clock(noon + MINUTE)} 自动继续。`)
  assert.equal(line({ resetAtMs: null }), `没有给出重置时间，约 ${clock(noon + MINUTE)} 再试一次。`)
  const later = new Date(noon + 4 * 24 * 60 * MINUTE)
  const date = `${later.getMonth() + 1}月${later.getDate()}日 12:00`
  assert.equal(line({ resetAtMs: later.getTime(), resumeAtMs: null }), `约 ${date} 恢复，届时需要你点击继续。`)
  assert.equal(line({ resumeAtMs: null }, false), `自动继续已关闭。约 ${clock(noon)} 恢复，届时需要你点击继续。`)
  assert.equal(line({ resumeAtMs: null, resetAtMs: 1 }), '额度应已恢复，点击继续即可。')
  assert.equal(line({ resumeAtMs: null, resetAtMs: null }), '没有给出重置时间，需要你点击继续。')
  assert.equal(line({ state: 'needs_user', reason: '项目分支有新提交，没有继续' }), '项目分支有新提交，没有继续')
  assert.equal(ui.waitTitle(wait({ billing: true })), 'codex 余额不足')
  assert.equal(ui.waitTitle(wait({ state: 'resuming' })), '正在继续')
})

test('kept results are named, and unknown names are left out', { skip }, () => {
  assert.equal(ui.keptText(wait()), '')
  assert.equal(ui.keptText(wait({ kept: ['task_frozen'] })), '已保留：子任务 api 的实现，检查和测试已通过，待复核')
  assert.equal(ui.keptText(wait({ kept: ['proposals', 'new_kind', 'contract'] })), '已保留：已提交的提案、共同约定')
  for (const name of ['draft', 'task_partial', 'answers', 'critiques', 'work_items']) assert.notEqual(ui.keptText(wait({ kept: [name] })), '')
})

test('English has a text for everything, including reasons of the engine', { skip }, () => {
  ui.setActiveLocale('en')
  try {
    const kept = ['draft', 'task_frozen', 'task_partial', 'answers', 'proposals', 'critiques', 'contract', 'work_items']
    const texts = [ui.waitTitle(wait()), ui.waitLine(wait({ resumeAtMs: null }), false), ui.keptText(wait({ kept })), ui.replaceText(wait(), 'claude')]
    const reasons = [
      '余额不足，需要你处理', '已连续等待 3 次，仍没有进展', '项目分支有新提交，没有继续', '断点缺失，没有自动继续',
      '成员 codex 已移除、停用或更换模型，没有继续', 'codex 与席位 claude 使用相同的模型，不能作为独立观点，请选择其他成员',
      '额度不足，约 1 月 3 日 10:00 恢复', 'codex 额度不足，约 15:00 恢复。已完成的部分保留，恢复后在原处继续',
      '统一交付已完成，曾因额度不足缺席：codex、agy',
    ]
    for (const text of [...texts, ...reasons.map(ui.engineText)]) assert.doesNotMatch(text, /[\u4e00-\u9fff]/)
    assert.equal(ui.engineText(reasons[6]), 'Out of quota, back around 1/3 10:00')
  } finally {
    ui.setActiveLocale('zh')
  }
})

test('waiting work is neither running nor failed', { skip }, () => {
  const study = { round: 'round', phase: 'answer', seats: [{ who: 'codex', state: 'cooldown', submitted: false, resetAtMs: noon }] }
  const open = room({ study })
  const paused = room({ study, quotaWaits: [wait({ kind: 'study', target: 'round' })] })
  assert.deepEqual([ui.isStudying(open), ui.roomStatus(open)], [true, 'studying'])
  assert.deepEqual([ui.isStudying(paused), ui.isRoomBusy(paused), ui.roomStatus(paused)], [false, false, 'waiting'])
  assert.equal(ui.planObstacle(paused), null)
  assert.deepEqual([ui.readStudy(paused).seats[0].needsRetry, ui.readStudy(paused).seats[0].resetAtMs], [false, noon])

  const status = (planStatus, changes) => ui.roomStatus(room({ plan: plan(planStatus), quotaWaits: [wait(changes)] }))
  assert.equal(status('stopped'), 'waiting')
  assert.equal(status('stopped', { state: 'needs_user' }), 'blocked')
  // Another task needs a decision, which does not wait for quota.
  assert.equal(status('blocked'), 'blocked')
  // The draft is shown while its review waits.
  assert.equal(status('draft', { kind: 'draft' }), 'waiting')

  const runs = [{ runId: 'r1', phase: 'ExecutingWork', finishedAt: null, waiting }]
  assert.equal(ui.isRunActive({ run: run({ waiting }), runs }), false)
  assert.equal(ui.runNeedsRecovery(run({ waiting })), false)
  const stateOf = (changes) => ui.layoutFlow(run(changes), 900).nodes.find(({ name }) => name === 'wi-1').state
  assert.deepEqual([stateOf({ running: true }), stateOf({ waiting }), stateOf()], ['active', 'waiting', 'failed'])
  assert.deepEqual([ui.NODE_LABELS.CoolingDown, ui.phaseTone('CoolingDown')], ['冷却中', 'neutral'])
})

test('the sidebar of Orca asks only when somebody has to decide', { skip }, () => {
  const summary = (state) => ui.summarizeRoom(room({ plan: plan('stopped'), quotaWaits: [wait({ state })] }))
  assert.deepEqual([summary('waiting').plan, summary('waiting').pending], ['v4 等待额度', []])
  assert.deepEqual([summary('needs_user').plan, summary('needs_user').pending.length], ['v4 已停止', 1])
  assert.equal(ui.statusBarSummary(summary('needs_user')).tone, 'warning')
})

test('replacements leave out who takes part already', { skip }, () => {
  const peers = [peer('codex'), peer('claude'), peer('agy', { health: 'cooldown' }), peer('old', { paused: true })]
  const provider = (id) => ({ id, label: id, state: 'connected', isCustom: false })
  const state = { providerStatuses: ['claude', 'codex', 'agy'].map(provider), convergence: { run: run({ nodes: [{ meta: { name: 'claude' } }] }) } }
  const names = (snapshot, changes) => ui.replacementsFor(snapshot, wait(changes), state).map(({ value }) => value)
  assert.deepEqual(names(room({}, peers)), ['claude', 'agy'])
  assert.match(ui.replacementsFor(room({}, peers), wait(), state)[1].label, /冷却中/)
  const study = { round: 'round', phase: 'answer', seats: [{ who: 'codex' }, { who: 'claude' }] }
  assert.deepEqual(names(room({ study }, peers), { kind: 'study', stage: 'answer' }), ['agy'])
  assert.deepEqual(names(room({ study }, peers), { kind: 'study', stage: 'summary' }), ['claude', 'agy'])
  assert.deepEqual(names(room({}, peers), { kind: 'converge' }), ['agy'])
  // Without seats, the room converges with providers.
  assert.deepEqual(names(room({}), { kind: 'converge' }), ['agy'])
  assert.match(ui.replaceText(wait(), 'claude'), /从头实现/)
  assert.doesNotMatch(ui.replaceText(wait({ stage: 'reviewing' }), 'claude'), /从头实现/)
})

test('cooldowns name the pool and the time', { skip }, () => {
  const account = (key, changes) => ({ key, provider: '', resetAtMs: noon, sleepUntilMs: noon + MINUTE, billing: false, ...changes })
  const accounts = [account('claude/*'), account('agy/gemini', { resetAtMs: null }), account('agy/other', { billing: true })]
  assert.deepEqual(ui.accountsOf(accounts, 'agy').map(ui.cooldownText), [`Gemini 模型 · 额度冷却中 · 约 ${clock(noon + MINUTE)} 再试`, '其他模型 · 余额不足'])
  assert.deepEqual(ui.accountsOf(accounts, 'claude').map(ui.cooldownText), [`额度冷却中 · 约 ${clock(noon)} 恢复`])
  assert.deepEqual(ui.accountsOf(accounts, 'codex'), [])
  const resting = ui.memberStatus(peer('codex', { health: 'cooldown', sleepUntil: noon }))
  assert.deepEqual(resting, { label: `冷却中 · 约 ${clock(noon)} 恢复`, tone: 'neutral' })
})

/** Answers like an engine and records what was sent. */
async function open(metadata, isOld = false) {
  const sent = []
  const snapshot = () => room(structuredClone(metadata), [peer('claude')])
  const bridge = {
    capabilities: {},
    async request(method, params) {
      if (method.startsWith('quota.')) {
        if (isOld) throw new Error(`未知方法 ${method}`)
        sent.push([method, params])
      }
      if (method === 'quota.set_auto_resume') metadata.autoResumeQuota = params.enabled
      if (method === 'quota.status' || method === 'quota.set_auto_resume') return { accounts: [{ key: 'codex/*' }], autoResumeQuota: true }
      if (method === 'studio.rooms') return { current: 'shop', rooms: [] }
      if (method === 'control.runs') return { runs: [] }
      if (method === 'control.snapshot') return run()
      if (method === 'providers.status') return { providers: [] }
      return snapshot()
    },
    subscribe() {},
  }
  const store = new ui.StudioStore()
  const studio = ui.createStudio(bridge, store, new ui.StudioController(bridge, store))
  await studio.controller.refresh()
  return { studio, store, sent }
}

test('decisions name the wait, and the setting reaches the engine', { skip }, async () => {
  const { studio, store, sent } = await open({ quotaWaits: [wait()], autoResumeQuota: true })
  await studio.quota.resume(wait())
  await studio.quota.stop(wait())
  await studio.quota.replace(wait(), 'claude')
  assert.deepEqual(sent.splice(0), [
    ['quota.resume', { room: 'shop', waitId: 'w1' }],
    ['quota.stop', { room: 'shop', waitId: 'w1' }],
    ['quota.replace', { room: 'shop', waitId: 'w1', member: 'claude' }],
  ])
  assert.equal(store.state.submitting.size, 0)
  await studio.quota.setAutoResume(false)
  assert.deepEqual(sent, [['quota.set_auto_resume', { enabled: false }]])
  assert.equal(ui.autoResume(store.state.snapshot), false)
  await studio.quota.loadStatus()
  assert.equal(store.state.restingAccounts.length, 1)
})

test('an engine without the methods leaves the settings usable', { skip }, async () => {
  const { studio, store } = await open({}, true)
  await studio.quota.loadStatus()
  assert.deepEqual(store.state.restingAccounts, [])
  await assert.rejects(studio.quota.resume(wait()), /未知方法/)
  assert.equal(store.state.submitting.size, 0)
})

test('new work asks before it ends work that waits', { skip }, async () => {
  const { studio, store } = await open({ plan: plan('stopped'), quotaWaits: [wait()] })
  let started = 0
  const start = () => (started += 1)
  ui.replacingRun(studio, start)
  assert.equal(started, 1)
  ui.replacingPlan(studio, start)
  store.update({ convergence: { ...store.state.convergence, runs: [{ runId: 'r1', waiting }] } })
  const asked = store.state.confirmation
  ui.replacingRun(studio, start)
  assert.notEqual(store.state.confirmation, asked)
  assert.equal(started, 1)
  store.state.confirmation.onConfirm()
  assert.equal(started, 2)
})
