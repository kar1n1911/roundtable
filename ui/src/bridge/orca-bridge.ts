/** Orca's `.roundtable` custom editor. The plugin worker forwards each call to the daemon. */
import type { RpcMethod, RpcParams, RpcResult } from '../protocol/types'
import { roomFromEventData } from './http-bridge'
import {
  type HostBridge,
  type HostEventListener,
  StillRunningError,
  type Unsubscribe,
} from './types'
import { t } from '../i18n'

/** The part of Orca's frame API the Studio relies on. */
interface OrcaFrame {
  plugin: {
    request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<unknown>
    on(event: string, handler: (payload: unknown) => void): { dispose(): void }
  }
  storage: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<unknown>
  }
}

/** Orca's upper limit. Drafting a plan waits for a model and can take longer than this. */
const REQUEST_TIMEOUT_MS = 120_000

function orcaFrame(): OrcaFrame | null {
  const frame = (window as Window & { orca?: Partial<OrcaFrame> }).orca
  return frame?.plugin && frame.storage ? (frame as OrcaFrame) : null
}

export function hasOrcaHost(): boolean {
  return orcaFrame() !== null
}

export function createOrcaBridge(): HostBridge {
  const frame = orcaFrame()
  if (!frame) throw new Error(t('当前页面不在 Orca 中'))

  async function request<Method extends RpcMethod>(
    method: Method,
    params: RpcParams<Method>,
  ): Promise<RpcResult<Method>> {
    const options = { timeoutMs: REQUEST_TIMEOUT_MS }
    try {
      return (await frame!.plugin.request('rpc', { method, params }, options)) as RpcResult<Method>
    } catch (error) {
      const timedOut = (error as { code?: unknown } | null)?.code === 'timeout'
      if (timedOut) throw new StillRunningError(t('圆桌仍在处理，完成后页面会自动更新'))
      throw error
    }
  }

  function subscribe(listener: HostEventListener): Unsubscribe {
    const subscriptions = [
      frame!.plugin.on('room.updated', (payload) => {
        const room = roomFromEventData(payload)
        if (room) listener({ type: 'room.updated', room })
      }),
      frame!.plugin.on('daemon.connection', (payload) => {
        const connected = (payload as { connected?: unknown } | null)?.connected === true
        listener({ type: 'connection', connected })
      }),
    ]
    return () => subscriptions.forEach((subscription) => subscription.dispose())
  }

  return {
    // Orca shows changes in its own editor, and the plugin manifest already ships the MCP server.
    capabilities: {
      host: 'orca',
      canOpenExternalEditor: false,
      canInstallExternalMcp: false,
      inDesktopWindow: false,
    },
    storage: {
      async get<Value>(key: string) {
        return ((await frame.storage.get(key)) ?? null) as Value | null
      },
      async set(key, value) {
        await frame.storage.set(key, value)
      },
    },
    request,
    subscribe,
    async openInEditor() {
      throw new Error(t('请在 Orca 的文件列表中打开'))
    },
  }
}
