import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// The plugin tests of `node --test` also run in checkouts without `npm ci`.
const esbuild = await import('esbuild').catch(() => null)
const skip = !esbuild && 'needs npm ci'

async function loadModules() {
  const { outputFiles } = await esbuild.build({
    stdin: {
      contents: `
        export { ProviderController } from './features/settings/provider-controller'
        export { StudioStore } from './state/store'`,
      resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    write: false,
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
}

test('a forced check is not answered by one that began without force', { skip }, async () => {
  const { ProviderController, StudioStore } = await loadModules()
  globalThis.window = new EventTarget()
  const sent = []
  const request = async (_, { force }) => {
    sent.push(force)
    return { providers: [] }
  }
  const providers = new ProviderController({ request }, new StudioStore(), async () => {})
  await Promise.all([providers.refresh(), providers.refresh(true), providers.refresh()])
  assert.deepEqual(sent, [false, true])
  await providers.refresh()
  assert.deepEqual(sent, [false, true, false])
})

test('forced checks share a probe and survive a failed cached request', { skip }, async () => {
  const { ProviderController, StudioStore } = await loadModules()
  globalThis.window = new EventTarget()
  const sent = []
  const request = async (_, { force }) => {
    sent.push(force)
    if (!force) throw new Error('offline')
    return { providers: [] }
  }
  const store = new StudioStore()
  const providers = new ProviderController({ request }, store, async () => {})
  await Promise.all([providers.refresh(), providers.refresh(true)])
  assert.deepEqual(sent, [false, true])
  assert.equal(store.state.providerCheck.failure, '')
  await Promise.all([providers.refresh(true), providers.refresh(true)])
  assert.deepEqual(sent, [false, true, true])
})
