import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

// The plugin tests of `node --test` also run in checkouts without `npm ci`.
const esbuild = await import('esbuild').catch(() => null)
const skip = !esbuild && 'needs npm ci'

/** The sources import each other without file extensions, so they are bundled first. */
async function loadStudio() {
  const folder = await mkdtemp(join(tmpdir(), 'roundtable-ui-'))
  const bundle = join(folder, 'studio.mjs')
  await esbuild.build({
    stdin: {
      contents: `
        export { createStudio } from './app/create-studio'
        export { projectRooms } from './features/rooms/room-order'
        export { StudioController } from './state/controller'
        export { StudioStore } from './state/store'`,
      resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    outfile: bundle,
  })
  const studio = await import(pathToFileURL(bundle))
  await rm(folder, { recursive: true })
  return studio
}
const { StudioController, StudioStore, createStudio, projectRooms } = esbuild ? await loadStudio() : {}

// The provider check listens for the window to come back to the front.
globalThis.window = new EventTarget()

const project = { name: 'shop', path: '/w/shop' }
const finished = (runId) => ({ runId, title: runId, phase: 'Completed', startedAt: '1', finishedAt: '2' })

/** Two finished ideas in `main` and one project. */
async function open() {
  const engine = {
    runs: { main: [finished('latest'), finished('older')], shop: [finished('base')] },
    request(method, params) {
      const room = params.room ?? params.payload?.room
      const run = ({ runId, finishedAt }) => ({ runId, running: !finishedAt })
      switch (method) {
        case 'studio.rooms':
          return { current: 'main', rooms: [{ room: 'main', project: null }, { room: 'shop', project }] }
        case 'control.runs':
          return { runs: engine.runs[room] }
        case 'control.snapshot':
          return run(engine.runs[room].find(({ runId }) => runId === params.runId) ?? engine.runs[room][0])
        case 'control.project_brief':
          return null
        default:
          return { room, online: true, project: room === 'shop' ? project : null, peers: [], events: [], tasks: [], metadata: {} }
      }
    },
  }
  const bridge = { capabilities: {}, request: async (method, params) => structuredClone(engine.request(method, params)) }
  const store = new StudioStore()
  const studio = createStudio(bridge, store, new StudioController(bridge, store))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  await studio.controller.refresh()
  await settle()
  return { engine, settle, store, studio, shown: () => store.state.convergence }
}

test('projects never contain the room for ideas', { skip }, () => {
  const rooms = [{ room: 'main', project: null }, { room: 'shop', project }]
  const names = (state) => projectRooms({ rooms, snapshot: null, ...state }).map(({ room }) => room)
  assert.deepEqual(names({ room: 'main' }), ['shop'])
  assert.deepEqual(names({ room: 'lab' }), ['shop'])
  assert.deepEqual(names({ room: 'main', rooms: [] }), [])
})

test('a new idea leaves the finished one, which stays reachable', { skip }, async () => {
  const { shown, settle, store, studio } = await open()
  assert.equal(shown().isNewIdea, false)
  store.setForm('main', 'omni-goal', 'unfinished')
  store.setForm('main', 'omni-files', [{ name: 'draft.txt', text: 'draft' }])
  store.update({ view: 'plan', settingsTab: 'mcp' })
  await studio.startNewIdea()
  assert.equal(shown().isNewIdea, true)
  assert.equal(store.form('main', 'omni-goal'), undefined)
  assert.equal(store.form('main', 'omni-files'), undefined)
  assert.equal(store.form('main', 'previous-idea').text, 'unfinished')
  assert.equal(store.form('main', 'previous-idea').files[0].name, 'draft.txt')
  assert.equal(shown().runs.length, 2)
  assert.deepEqual([store.state.view, store.state.settingsTab, store.state.ideaVisits], ['studio', null, 1])
  // Background reads must not bring the old result back.
  store.markRoomChanged()
  await settle()
  assert.equal(shown().isNewIdea, true)
  const opening = studio.convergence.open('older')
  assert.equal(shown().run, null)
  await opening
  assert.deepEqual([shown().run.runId, shown().isNewIdea], ['older', false])
})

test('coming from a project starts empty, unless an idea is in progress', { skip }, async () => {
  const { engine, shown, settle, store, studio } = await open()
  await studio.openRoom('shop')
  await settle()
  assert.deepEqual([shown().run.runId, shown().isNewIdea], ['base', false])
  await studio.startNewIdea()
  await settle()
  assert.deepEqual([store.state.room, shown().isNewIdea], ['main', true])
  await studio.openRoom('shop')
  engine.runs.main.unshift({ ...finished('live'), phase: 'Proposing', finishedAt: null })
  await studio.startNewIdea()
  await settle()
  assert.deepEqual([shown().run.runId, shown().isNewIdea], ['live', false])
  await studio.openRoom('shop')
  assert.ok(store.state.liveRooms.has('main'))
  await studio.startNewIdea()
  await settle()
  engine.runs.main[0] = finished('live')
  store.markRoomChanged()
  await settle()
  assert.deepEqual([shown().run.runId, shown().isNewIdea], ['live', false])
  assert.ok(!store.state.liveRooms.has('main'))
})
