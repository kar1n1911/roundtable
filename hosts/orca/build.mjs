// Assembles the installable Orca plugin in dist/orca from this folder and the shared UI bundle.
// Usage: npm run build:ui && node hosts/orca/build.mjs
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const hostDirectory = dirname(fileURLToPath(import.meta.url))
const repository = resolve(hostDirectory, '../..')
const uiBundle = join(repository, 'dist/ui')
const output = join(repository, 'dist/orca')

/** Orca opens the editor with an empty document, so the stylesheet travels inside the script. */
async function writeStudioBundle() {
  const [script, styles] = await Promise.all([
    readFile(join(uiBundle, 'app.js'), 'utf8'),
    readFile(join(uiBundle, 'app.css'), 'utf8'),
  ])
  const injectStyles =
    `{const style=document.createElement('style');` +
    `style.textContent=${JSON.stringify(styles)};document.head.append(style)}\n`
  await writeFile(join(output, 'ui/studio.js'), injectStyles + script)
}

const shared = { bundle: true, format: 'esm', charset: 'utf8', logLevel: 'info' }

await rm(output, { recursive: true, force: true })
await mkdir(join(output, 'ui'), { recursive: true })
await Promise.all([
  writeStudioBundle(),
  copyFile(join(hostDirectory, 'orca-plugin.json'), join(output, 'orca-plugin.json')),
  copyFile(join(repository, 'listing/icon.png'), join(output, 'icon.png')),
  copyFile(join(repository, 'LICENSE'), join(output, 'LICENSE')),
  esbuild.build({
    ...shared,
    entryPoints: [join(hostDirectory, 'worker.ts')],
    outfile: join(output, 'worker.mjs'),
    platform: 'node',
    target: 'node20',
  }),
  esbuild.build({
    ...shared,
    entryPoints: [join(hostDirectory, 'panel.tsx')],
    outfile: join(output, 'panel.js'),
    platform: 'neutral',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'orca',
    external: ['orca', 'orca/*'],
  }),
])
