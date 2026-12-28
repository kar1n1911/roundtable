/**
 * The slice of Orca's worker API and of Node this adapter uses. `orca plugin types` generates
 * the full typings, but only into an ignored folder, so the repository typecheck cannot rely on it.
 */
interface OrcaWorker {
  commands: { register(commandId: string, handler: () => unknown): unknown }
  host: { call(method: string, params?: unknown): Promise<unknown> }
  panels: {
    handle(name: string, handler: (input: unknown) => unknown): unknown
    post(event: string, payload?: unknown): void
  }
  /** The plugin's own store. Its panels and editors read and write the same one. */
  storage: {
    get(key: string): Promise<unknown>
    onDidChange(listener: (change: { key: string }) => void): unknown
  }
  log(message: string): void
}

interface ImportMeta {
  readonly url: string
}

declare const process: { env: Record<string, string | undefined> }

declare module 'node:child_process' {
  interface SpawnedProcess {
    on(event: 'error', listener: (error: Error) => void): void
    unref(): void
  }
  interface SpawnOptions {
    detached?: boolean
    stdio?: 'ignore'
    windowsHide?: boolean
  }
  export function spawn(file: string, args: string[], options: SpawnOptions): SpawnedProcess
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; windowsHide?: boolean },
    callback: (error: Error | null) => void,
  ): void
}

declare module 'node:fs/promises' {
  export function mkdir(path: string, options: { recursive: boolean }): Promise<unknown>
  export function writeFile(path: string, text: string): Promise<void>
}

declare module 'node:os' {
  export function homedir(): string
}

declare module 'node:path' {
  export function basename(path: string): string
  export function dirname(path: string): string
  export function join(...parts: string[]): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string
}
