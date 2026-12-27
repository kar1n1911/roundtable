import type { RpcMethod, RpcParams, RpcResult } from '../protocol/types'

export type HostKind = 'web' | 'tauri' | 'orca'
export type ExternalEditorId = 'cursor' | 'vscode' | 'orca'

/** What the current host can do beyond plain RPC. Pages hide controls the host lacks. */
export interface HostCapabilities {
  host: HostKind
  canOpenExternalEditor: boolean
  canInstallExternalMcp: boolean
  /** The page is shown in the desktop app's own window, whatever transport it uses. */
  inDesktopWindow: boolean
}

export type HostEvent =
  | { type: 'room.updated'; room: string }
  /** The event stream connected or dropped. After a reconnect, events may have been missed. */
  | { type: 'connection'; connected: boolean }

export type HostEventListener = (event: HostEvent) => void
export type Unsubscribe = () => void

/** Small JSON preferences, such as the user's own team templates. */
export interface HostStorage {
  get<Value>(key: string): Promise<Value | null>
  set(key: string, value: unknown): Promise<void>
}

export interface OpenFileRequest {
  editor: ExternalEditorId
  projectPath: string
  /** Relative to the project. Omit to open the project itself. */
  filePath?: string
}

/** The only channel between Studio pages and the machine they run on. */
export interface HostBridge {
  readonly capabilities: HostCapabilities
  readonly storage: HostStorage
  request<Method extends RpcMethod>(
    method: Method,
    params: RpcParams<Method>,
  ): Promise<RpcResult<Method>>
  subscribe(listener: HostEventListener): Unsubscribe
  /** Rejects on hosts where `canOpenExternalEditor` is false. */
  openInEditor(request: OpenFileRequest): Promise<void>
}

/** The host stopped waiting for an answer, but the engine is still working on the request. */
export class StillRunningError extends Error {}
