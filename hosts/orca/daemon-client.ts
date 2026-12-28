/** HTTP and SSE client for the local Roundtable daemon, which it starts when needed. */
import { spawn } from 'node:child_process'
import { t } from '../../ui/src/i18n'

const DEFAULT_PORT = '4317'
const START_TIMEOUT_MS = 10_000
const HEALTH_RETRY_MS = 250
const RECONNECT_DELAY_MS = 5_000

const port = process.env.ROUNDTABLE_PORT || DEFAULT_PORT
const baseUrl = `http://127.0.0.1:${port}`
let starting: Promise<void> | null = null

const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

async function isHealthy(): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2_000) })
    return response.ok
  } catch {
    return false
  }
}

async function startDaemon(): Promise<void> {
  let launchError: Error | null = null
  const command = process.env.ROUNDTABLE_CLI || 'roundtable'
  // Detached: the daemon also serves the web page, the desktop app and MCP clients.
  const options = { detached: true, stdio: 'ignore', windowsHide: true } as const
  const daemon = spawn(command, ['serve', '--port', port], options)
  daemon.on('error', (error) => {
    launchError = error
  })
  daemon.unref()

  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (await isHealthy()) return
    if (launchError) throw new Error(t('找不到 roundtable 命令，请先安装圆桌命令行'))
    await delay(HEALTH_RETRY_MS)
  }
  throw new Error(t('圆桌后台启动超时，请在终端运行 roundtable serve 查看原因'))
}

/** Concurrent callers share one start. */
export async function ensureDaemon(): Promise<void> {
  if (await isHealthy()) return
  starting ??= startDaemon().finally(() => {
    starting = null
  })
  await starting
}

/** Never retries: a command may already have run when its answer was lost. */
export async function callDaemon(method: string, params: unknown): Promise<unknown> {
  await ensureDaemon()
  const response = await fetch(`${baseUrl}/api/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, params }),
  })
  const envelope = (await response.json()) as { ok: boolean; result?: unknown; error?: string }
  if (!envelope.ok) throw new Error(envelope.error || t('圆桌后台未能完成请求'))
  return envelope.result
}

export interface EventHandlers {
  onRoomUpdated(room: string): void
  onConnection(connected: boolean): void
}

function dispatchEvent(block: string, handlers: EventHandlers): void {
  const lines = block.split('\n')
  if (!lines.includes('event: room.updated')) return
  const data = lines.find((line) => line.startsWith('data:'))?.slice('data:'.length)
  try {
    const payload = JSON.parse(data ?? '') as { room?: unknown }
    if (typeof payload.room === 'string') handlers.onRoomUpdated(payload.room)
  } catch {
    // A malformed event only delays the refresh until the next one.
  }
}

async function readEvents(handlers: EventHandlers, signal: AbortSignal): Promise<void> {
  const response = await fetch(`${baseUrl}/api/events`, { signal })
  if (!response.ok || !response.body) return
  handlers.onConnection(true)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    buffer = (buffer + value).replaceAll('\r\n', '\n')
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() ?? ''
    for (const block of blocks) dispatchEvent(block, handlers)
  }
}

/** Follows the event stream until the returned function is called. Does not start the daemon. */
export function followEvents(handlers: EventHandlers): () => void {
  const controller = new AbortController()
  const follow = async () => {
    while (!controller.signal.aborted) {
      await readEvents(handlers, controller.signal).catch(() => {})
      if (controller.signal.aborted) return
      handlers.onConnection(false)
      await delay(RECONNECT_DELAY_MS)
    }
  }
  void follow()
  return () => controller.abort()
}
