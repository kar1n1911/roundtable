// Builds the Studio frontend into dist/ui, the static folder every host serves.
// Usage: node ui/build.mjs [--watch]
import { execFile } from 'node:child_process'
import { watch } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import * as esbuild from 'esbuild'

const run = promisify(execFile)
const uiDirectory = dirname(fileURLToPath(import.meta.url))
const repository = resolve(uiDirectory, '..')
const output = join(repository, 'dist/ui')
const assets = join(output, 'assets')
const watching = process.argv.includes('--watch')
/** The script behind the `tailwindcss` command. Windows cannot start the .cmd shim directly. */
const tailwind = join(repository, 'node_modules/@tailwindcss/cli/dist/index.mjs')

async function buildStyles() {
  const input = join(uiDirectory, 'src/styles/app.css')
  const args = [tailwind, '-i', input, '-o', join(output, 'app.css'), '--minify']
  await run(process.execPath, args, { cwd: repository, windowsHide: true })
}

async function buildScript() {
  await esbuild.build({
    entryPoints: { app: join(uiDirectory, 'src/main.tsx') },
    outdir: output,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    charset: 'utf8',
    minify: !watching,
    sourcemap: watching ? 'inline' : false,
    define: { 'process.env.NODE_ENV': watching ? '"development"' : '"production"' },
    logLevel: 'info',
  })
}

/** Both addresses stay valid: index.html loads `/assets/app.js`, the Orca build reads `app.js`. */
async function buildAll() {
  await mkdir(assets, { recursive: true })
  await Promise.all([
    buildStyles(),
    buildScript(),
    copyFile(join(uiDirectory, 'index.html'), join(output, 'index.html')),
  ])
  for (const file of ['app.js', 'app.css']) {
    await copyFile(join(output, file), join(assets, file))
  }
}

function rebuildOnChange() {
  let timer
  watch(join(uiDirectory, 'src'), { recursive: true }, () => {
    clearTimeout(timer)
    timer = setTimeout(() => buildAll().catch((error) => console.error(error.message)), 100)
  })
}

await rm(output, { recursive: true, force: true })
await buildAll()
if (watching) rebuildOnChange()
