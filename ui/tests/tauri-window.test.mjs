import assert from 'node:assert/strict'
import test from 'node:test'
import { watchFullscreen } from '../src/bridge/tauri-window.ts'

test('fullscreen follows the latest resize, settles and stops on unsubscribe', async (t) => {
  const calls = []
  const states = []
  const events = new EventTarget()
  const timers = new Map()
  globalThis.window = Object.assign(events, {
    setTimeout(fn, delay) {
      assert.equal(delay, 700)
      timers.set(fn, fn)
      return fn
    },
    clearTimeout(id) { timers.delete(id) },
  })
  t.after(() => { delete globalThis.window })
  watchFullscreen(() => assert.fail('no shell'))()
  window.__TAURI_INTERNALS__ = {
    invoke(command) {
      assert.equal(command, 'plugin:window|is_fullscreen')
      const pending = Promise.withResolvers()
      calls.push(pending)
      return pending.promise
    },
  }
  const stop = watchFullscreen((value) => states.push(value))
  const resize = () => window.dispatchEvent(new Event('resize'))
  resize()
  calls[1].resolve(true)
  calls[0].resolve(false)
  await Promise.resolve()
  assert.deepEqual(states, [true])
  resize()
  assert.equal(timers.size, 1)
  calls[2].reject(new Error('unavailable'))
  await Promise.resolve()
  assert.deepEqual(states, [true, false])
  const [settle] = timers.values()
  settle()
  calls[3].resolve(true)
  await Promise.resolve()
  resize()
  stop()
  calls[4].resolve(false)
  resize()
  await Promise.resolve()
  assert.equal(calls.length, 5)
  assert.equal(timers.size, 0)
  assert.deepEqual(states, [true, false, true])
})
