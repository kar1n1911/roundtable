/** Tauri v2 desktop app. Talks to `hosts/desktop` over IPC without the @tauri-apps/api package. */
import type { RpcMethod, RpcParams, RpcResult } from '../protocol/types'
import { browserStorage, createHttpBridge, roomFromEventData } from './http-bridge'
import type { HostBridge, HostEventListener, OpenFileRequest, Unsubscribe } from './types'
import { t } from '../i18n'

interface TauriInternals {
  invoke<Result>(command: string, args?: Record<string, unknown>): Promise<Result>
  transformCallback(callback: (payload: unknown) => void): number
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals
    __TAURI_EVENT_PLUGIN_INTERNALS__?: {
      unregisterListener(event: string, eventId: number): void
    }
  }
}

/** Tauri event names cannot contain dots, so the shell renames `room.updated`. */
const ROOM_UPDATED_EVENT = 'room-updated'

function toError(reason: unknown): Error {
  // Tauri rejects with whatever the Rust command returned, normally a string.
  return reason instanceof Error ? reason : new Error(String(reason))
}

export function hasTauriHost(): boolean {
  return typeof window.__TAURI_INTERNALS__?.invoke === 'function'
}

function subscribeToShell(internals: TauriInternals, listener: HostEventListener): Unsubscribe {
  let closed = false
  let eventId: number | null = null

  const unlisten = (registeredId: number) => {
    window.__TAURI_EVENT_PLUGIN_INTERNALS__?.unregisterListener(ROOM_UPDATED_EVENT, registeredId)
    const args = { event: ROOM_UPDATED_EVENT, eventId: registeredId }
    void internals.invoke('plugin:event|unlisten', args).catch(() => {})
  }
  const handler = internals.transformCallback((message) => {
    const payload = (message as { payload?: unknown } | null)?.payload
    const room = roomFromEventData(payload)
    if (room && !closed) listener({ type: 'room.updated', room })
  })

  internals
    .invoke<number>('plugin:event|listen', {
      event: ROOM_UPDATED_EVENT,
      target: { kind: 'Any' },
      handler,
    })
    .then((registeredId) => {
      eventId = registeredId
      if (closed) unlisten(registeredId)
      else listener({ type: 'connection', connected: true })
    })
    .catch(() => listener({ type: 'connection', connected: false }))

  return () => {
    closed = true
    if (eventId !== null) unlisten(eventId)
  }
}

/**
 * Picks the transport once, at startup. Falling back per request could run a command twice
 * when the shell had already executed it before failing.
 *
 * When a daemon is already running, the shell loads this page from it. That origin may not
 * use IPC, so `desktop_info` is refused and the page talks to the daemon over HTTP instead.
 */
export async function createTauriBridge(): Promise<HostBridge> {
  const internals = window.__TAURI_INTERNALS__
  if (!internals) throw new Error(t('当前页面不在圆桌桌面版中'))
  const hasShellAccess = await internals.invoke('desktop_info').then(
    () => true,
    () => false,
  )
  if (!hasShellAccess) return createHttpBridge()

  async function invokeShell<Result>(
    command: string,
    args: Record<string, unknown>,
  ): Promise<Result> {
    try {
      return await internals!.invoke<Result>(command, args)
    } catch (reason) {
      throw toError(reason)
    }
  }

  return {
    capabilities: {
      host: 'tauri',
      canOpenExternalEditor: true,
      canInstallExternalMcp: true,
      inDesktopWindow: true,
    },
    storage: browserStorage,
    request<Method extends RpcMethod>(method: Method, params: RpcParams<Method>) {
      return invokeShell<RpcResult<Method>>('rpc', { method, params })
    },
    subscribe: (listener) => subscribeToShell(internals, listener),
    openInEditor: (request: OpenFileRequest) => invokeShell<void>('open_in_editor', { request }),
  }
}
