/**
 * Thin Orca host adapter. Forwards panel requests to the local Roundtable daemon and relays
 * its events; every rule about rooms, studies and plans lives in the Rust engine.
 */
import type { RoomSnapshot } from '../../ui/src/protocol/types'
import { callDaemon, followEvents } from './daemon-client'
import { openStudio } from './open-studio'
import {
  LOCALE_KEY,
  OFFLINE_SUMMARY,
  type SidebarSummary,
  sidebarLocale,
  statusBarSummary,
  summarizeRoom,
} from './sidebar-panel'
import { setActiveLocale, t } from '../../ui/src/i18n'

const STATUS_BAR_ITEM = 'roundtable'

let stopFollowing: () => void = () => {}

/** The panel only sends JSON; check the envelope before passing it on. */
function readRpcInput(input: unknown): { method: string; params: unknown } {
  const request = input as { method?: unknown; params?: unknown } | null
  if (typeof request?.method !== 'string') throw new Error(t('无效的圆桌请求'))
  return { method: request.method, params: request.params ?? {} }
}

async function currentSummary(): Promise<SidebarSummary> {
  const { current } = (await callDaemon('studio.rooms', {})) as { current: string }
  const payload = { action: 'read', room: current || 'main', after: 0 }
  const snapshot = await callDaemon('studio.command', { domain: 'discussion', payload })
  return summarizeRoom(snapshot as RoomSnapshot)
}

export default function activate(orca: OrcaWorker): void {
  stopFollowing()
  let refreshing = false
  let refreshAgain = false
  let online = false

  /** Status bar and sidebar texts are written here, so the worker follows the Studio's language. */
  async function loadLocale(): Promise<void> {
    setActiveLocale(sidebarLocale(await orca.storage.get(LOCALE_KEY).catch(() => null)))
  }

  async function publishSummary(summary: SidebarSummary): Promise<void> {
    orca.panels.post('sidebar.summary', summary)
    const item = { id: STATUS_BAR_ITEM, visible: true, ...statusBarSummary(summary) }
    await orca.host.call('statusBar.update', item)
  }

  /** A burst of events causes at most one more refresh after the running one. */
  async function refreshSummary(): Promise<void> {
    if (refreshing) {
      refreshAgain = true
      return
    }
    refreshing = true
    try {
      do {
        refreshAgain = false
        await publishSummary(await currentSummary())
      } while (refreshAgain)
    } catch (error) {
      orca.log(`Sidebar refresh failed: ${String(error)}`)
    } finally {
      refreshing = false
    }
  }

  orca.panels.handle('rpc', (input) => {
    const { method, params } = readRpcInput(input)
    return callDaemon(method, params)
  })
  orca.panels.handle('sidebar.summary', () => loadLocale().then(currentSummary))
  orca.panels.handle('studio.open', async () => ({ message: await openStudio(orca) }))
  orca.commands.register('roundtable.openStudio', () => openStudio(orca))

  void loadLocale()
  orca.storage.onDidChange(({ key }) => {
    if (key !== LOCALE_KEY) return
    // Reading a summary would start a stopped daemon, so the offline one is only translated.
    void loadLocale().then(() => (online ? refreshSummary() : publishSummary(OFFLINE_SUMMARY)))
  })

  stopFollowing = followEvents({
    onRoomUpdated(room) {
      orca.panels.post('room.updated', { room })
      void refreshSummary()
    },
    onConnection(connected) {
      online = connected
      orca.panels.post('daemon.connection', { connected })
      if (connected) void refreshSummary()
      else void publishSummary(OFFLINE_SUMMARY).catch(() => {})
    },
  })
}

export function deactivate(): void {
  // The daemon keeps running: other hosts may be using it.
  stopFollowing()
}
