/** Opens the Studio editor, switched to the project focused in Orca. */
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { callDaemon } from './daemon-client'
import { t } from '../../ui/src/i18n'

const ENTRY_TEXT = 'Roundtable · Open with the Orca Roundtable plugin. No discussion data is stored in this file.\n'
const DEVELOPMENT_PLUGIN = 'local.roundtable'

interface WorkspaceRow {
  id: string
  path: string
  hostId: string | null
}

/** Installed plugins live in `plugins/<key>/<version hash>/`; anything else is a dev checkout. */
function pluginKey(): string {
  const keyDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
  const isInstalled = basename(dirname(keyDirectory)) === 'plugins'
  return isInstalled ? basename(keyDirectory) : DEVELOPMENT_PLUGIN
}

function runOrca(args: string[]): Promise<void> {
  const command = process.env.ORCA_CLI_COMMAND || 'orca'
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 15_000, windowsHide: true }, (error) => {
      if (error) reject(new Error(t('未能通过 Orca 命令行打开圆桌主页面')))
      else resolve()
    })
  })
}

/** Path of the focused workspace, or null when there is none on this machine. */
async function focusedProjectPath(orca: OrcaWorker): Promise<string | null> {
  const focused = (await orca.host.call('workspace.readContext')) as { workspaceId?: string } | null
  if (!focused?.workspaceId) return null
  const list = (await orca.host.call('workspace.list')) as { workspaces: WorkspaceRow[] }
  const workspace = list.workspaces.find((row) => row.id === focused.workspaceId)
  const isLocal = workspace?.hostId === null || workspace?.hostId === 'local'
  return workspace && isLocal ? workspace.path : null
}

export async function openStudio(orca: OrcaWorker): Promise<string> {
  const projectPath = await focusedProjectPath(orca).catch(() => null)
  if (projectPath) {
    const payload = { action: 'open_directory', path: projectPath, create_mode: 'existing' }
    await callDaemon('studio.command', { domain: 'workspace', payload })
  }
  // The entry file stays in the data directory, so opening the Studio never touches a project.
  const dataDirectory = process.env.ROUNDTABLE_DATA_DIR || join(homedir(), '.orca-roundtable')
  const entryFile = join(dataDirectory, 'studio', 'main.roundtable')
  await mkdir(dirname(entryFile), { recursive: true })
  await writeFile(entryFile, ENTRY_TEXT)
  await runOrca(['plugin', 'open', pluginKey(), '--editor', entryFile, '--json'])
  return t('已打开圆桌主页面')
}
