/** Standalone web mode: fetch, server-sent events and localStorage. */
import type { RpcEnvelope, RpcMethod, RpcParams, RpcResult } from '../protocol/types'
import type { HostBridge, HostEventListener, HostStorage, Unsubscribe } from './types'
import { t } from '../i18n'

/** Tauri injects its runtime into every page of the desktop window, including the daemon's. */
export function hasTauriRuntime(): boolean {
  return '__TAURI_INTERNALS__' in window
}

const STORAGE_PREFIX = 'roundtable:'

export const browserStorage: HostStorage = {
  async get<Value>(key: string): Promise<Value | null> {
    const stored = localStorage.getItem(STORAGE_PREFIX + key)
    if (stored === null) return null
    try {
      return JSON.parse(stored) as Value
    } catch {
      return null
    }
  },
  async set(key, value) {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value))
  },
}

/** Reads `{"room": "..."}` from an event payload, or null when it is malformed. */
export function roomFromEventData(data: unknown): string | null {
  try {
    const payload: unknown = typeof data === 'string' ? JSON.parse(data) : data
    if (typeof payload !== 'object' || payload === null || !('room' in payload)) return null
    return typeof payload.room === 'string' ? payload.room : null
  } catch {
    return null
  }
}

async function readEnvelope<Result>(response: Response): Promise<RpcEnvelope<Result>> {
  try {
    return (await response.json()) as RpcEnvelope<Result>
  } catch {
    throw new Error(t('圆桌后台返回了无法识别的内容（HTTP {status}）', { status: response.status }))
  }
}

/** `baseUrl` is empty when the daemon itself serves this page. */
export function createHttpBridge(baseUrl = ''): HostBridge {
  async function request<Method extends RpcMethod>(
    method: Method,
    params: RpcParams<Method>,
  ): Promise<RpcResult<Method>> {
    let response: Response
    try {
      response = await fetch(`${baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, params }),
      })
    } catch {
      throw new Error(t('无法连接圆桌后台，请确认 roundtable 正在运行'))
    }
    const envelope = await readEnvelope<RpcResult<Method>>(response)
    if (!envelope.ok) throw new Error(envelope.error || t('圆桌后台未能完成请求'))
    return envelope.result
  }

  function subscribe(listener: HostEventListener): Unsubscribe {
    // EventSource reconnects by itself after a dropped connection.
    const stream = new EventSource(`${baseUrl}/api/events`)
    stream.addEventListener('open', () => listener({ type: 'connection', connected: true }))
    stream.addEventListener('error', () => listener({ type: 'connection', connected: false }))
    stream.addEventListener('room.updated', (event) => {
      const room = roomFromEventData((event as MessageEvent).data)
      if (room) listener({ type: 'room.updated', room })
    })
    return () => stream.close()
  }

  return {
    capabilities: {
      host: 'web',
      canOpenExternalEditor: false,
      canInstallExternalMcp: true,
      inDesktopWindow: hasTauriRuntime(),
    },
    storage: browserStorage,
    request,
    subscribe,
    async openInEditor() {
      throw new Error(t('网页版不能直接打开本机编辑器'))
    },
  }
}
