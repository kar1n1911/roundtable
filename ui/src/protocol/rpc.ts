/** The complete `POST /api/rpc` method table: parameters and result per method. */
import type { StudioCommand } from './commands'
import type { RunSnapshot, RunSummary } from './control'
import type {
  McpTargetInfo,
  ModelCatalog,
  PlanDiffView,
  ProviderInfo,
  PublishedDocument,
  RoomListEntry,
  RoomSnapshot,
  StudyHistoryItem,
  WorkflowTemplate,
} from './types'

export interface RpcMethodMap {
  'studio.command': { params: StudioCommand; result: RoomSnapshot }
  'studio.rooms': {
    params: Record<string, never>
    result: { current: string; rooms: RoomListEntry[] }
  }
  'studio.history': { params: { room: string }; result: { items: StudyHistoryItem[] } }
  'studio.report': {
    params: { room: string; round: string; phase: string }
    result: { documents: PublishedDocument[] }
  }
  'providers.list': { params: Record<string, never>; result: { providers: ProviderInfo[] } }
  'providers.models': { params: { provider: string; port?: number }; result: ModelCatalog }
  'workflows.list': { params: { room: string }; result: { items: WorkflowTemplate[] } }
  'workflows.save': {
    params: { room: string; workflow: WorkflowTemplate }
    result: { items: WorkflowTemplate[] }
  }
  'workflows.delete': {
    params: { room: string; id: string }
    result: { items: WorkflowTemplate[] }
  }
  'control.runs': { params: { room: string }; result: { runs: RunSummary[] } }
  /** Without a run ID, the engine answers with the active run or else the latest one. */
  'control.snapshot': { params: { room: string; runId?: string | null }; result: RunSnapshot }
  'control.start': {
    params: { room: string; goal: string; title?: string; nodes?: string[] }
    result: RunSnapshot
  }
  'control.cancel': { params: { room: string }; result: RunSnapshot }
  'plan.diff': { params: { room: string }; result: PlanDiffView }
  'mcp.targets': { params: Record<string, never>; result: { targets: McpTargetInfo[] } }
  'mcp.install': { params: { target: string }; result: { targets: McpTargetInfo[] } }
}

export type RpcMethod = keyof RpcMethodMap
export type RpcParams<Method extends RpcMethod> = RpcMethodMap[Method]['params']
export type RpcResult<Method extends RpcMethod> = RpcMethodMap[Method]['result']

/** Body of every `/api/rpc` response. */
export type RpcEnvelope<Result> = { ok: true; result: Result } | { ok: false; error: string }
