/** The complete `POST /api/rpc` method table: parameters and result per method. */
import type { StudioCommand } from './commands'
import type { ProjectBrief, RunKind, RunSnapshot, RunSummary, StageTargetKind } from './control'
import type { ConfigureProviderInput, ProviderStatus, ProviderTestResult } from './providers'
import type { QuotaStatus } from './quota'
import type {
  McpTargetInfo,
  ModelCatalog,
  PlanDiffView,
  ProjectRef,
  ProviderInfo,
  PublishedDocument,
  RoomListEntry,
  RoomSnapshot,
  StudyHistoryItem,
  WorkflowTemplate,
} from './types'

interface StageParams {
  room: string
  runId?: string | null
  targetKind: StageTargetKind
  targetId: string
}

interface WaitParams {
  room: string
  waitId: string
}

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
  /** Looks for the CLIs, their logins and the local server. Answers from a short cache unless forced. */
  'providers.status': { params: { force?: boolean }; result: { providers: ProviderStatus[] } }
  'providers.configure': { params: ConfigureProviderInput; result: { provider: ProviderStatus } }
  /** Only custom providers can be removed. */
  'providers.remove': { params: { id: string }; result: { ok: boolean; providers: ProviderStatus[] } }
  'providers.test': { params: { id: string; model?: string | null }; result: ProviderTestResult }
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
  /** `nodes` names providers, with an optional role as in `claude:skeptic`. */
  'control.start': {
    params: { room: string; goal: string; title?: string; kind?: RunKind; nodes?: string[] }
    result: RunSnapshot
  }
  'control.cancel': { params: { room: string }; result: RunSnapshot }
  'control.project_brief': { params: { room: string }; result: ProjectBrief }
  'control.analyze_project': {
    params: { room: string; focus?: string | null; nodes?: string[] }
    result: RunSnapshot
  }
  /** Answers only when the model has, which can take minutes. */
  'control.explain': { params: StageParams & { question: string }; result: RunSnapshot }
  /** Starts a new run that keeps every result the change does not touch. */
  /** `unpassed` with the ID `work_items` redoes all items that did not pass. It and `charter` need no instruction. */
  'control.revise_stage': {
    params: Omit<StageParams, 'targetKind'> & {
      targetKind: StageTargetKind | 'unpassed'
      instruction: string
      nodes?: string[]
    }
    result: RunSnapshot
  }
  /** Creates a Git project with the blueprint of a finished run, and a room for it. */
  'control.materialize_project': {
    params: { sourceRoom: string; runId?: string | null; path: string }
    result: { room: string; project: ProjectRef; runId: string }
  }
  'quota.status': { params: Record<string, never>; result: QuotaStatus }
  /** Goes on now, which also lets the account be tried before its reset time. */
  'quota.resume': { params: WaitParams; result: RoomSnapshot }
  /** Ends the automatic continuation and keeps the work. */
  'quota.stop': { params: WaitParams; result: RoomSnapshot }
  /** Hands the waiting step to another member and goes on. Convergence also accepts a provider. */
  'quota.replace': { params: WaitParams & { member: string }; result: RoomSnapshot }
  /** Applies to every room and to work that waits already. */
  'quota.set_auto_resume': { params: { enabled: boolean }; result: QuotaStatus }
  'plan.diff': { params: { room: string }; result: PlanDiffView }
  'mcp.targets': { params: Record<string, never>; result: { targets: McpTargetInfo[] } }
  'mcp.install': { params: { target: string }; result: { targets: McpTargetInfo[] } }
}

export type RpcMethod = keyof RpcMethodMap
export type RpcParams<Method extends RpcMethod> = RpcMethodMap[Method]['params']
export type RpcResult<Method extends RpcMethod> = RpcMethodMap[Method]['result']

/** Body of every `/api/rpc` response. */
export type RpcEnvelope<Result> = { ok: true; result: Result } | { ok: false; error: string }
