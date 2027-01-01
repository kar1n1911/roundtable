import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// The plugin tests of `node --test` also run in checkouts without `npm ci`.
const esbuild = await import('esbuild').catch(() => null)
const skip = !esbuild && 'needs npm ci'

async function loadParser() {
  const { outputFiles } = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/components/step-text.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
}

/** The compact form of the fixture, which the Swift tests read as well. */
function encode(block) {
  if (block.kind === 'step') return ['step', block.marker, block.depth, block.text]
  if (block.kind === 'callout') return ['callout', block.label, block.text]
  return [block.kind, block.text]
}

test('dense text splits into steps, headings and notes', { skip }, async (t) => {
  const { hasSteps, splitSteps } = await loadParser()
  const cases = JSON.parse(await readFile(new URL('./fixtures/step-text.json', import.meta.url), 'utf8'))
  for (const { name, source, blocks } of cases) {
    await t.test(name, () => assert.deepEqual(splitSteps(source).map(encode), blocks))
  }
  assert.equal(hasSteps(splitSteps('只改 README.md。')), false)
})
