/** State-changing commands, mirroring `crates/rt-protocol/src/rpc.rs`. */
import type {
  ContinuationSource,
  EffortMode,
  RoleId,
  StudyMaterial,
  WorkflowTemplate,
  WorkspacePermission,
} from './types'

export type TaskBoardOp =
  | 'claim'
  | 'release'
  | 'reclaim'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'close'

export type DiscussionCommand =
  | { action: 'read'; room: string; after?: number }
  | { action: 'say'; room: string; body: string }
  | { action: 'create_task'; room: string; title: string }
  | { action: 'transition_task'; room: string; task_id: number; op: TaskBoardOp; body?: string }

export interface StartResearchCommand {
  action: 'start'
  room: string
  question: string
  /** Empty lets the engine choose seats. */
  participants?: string[]
  materials?: StudyMaterial[]
  workflow?: WorkflowTemplate
  continuation?: ContinuationSource
  /** 32, 64 or 96. Omit for an automatic budget. */
  budget_kib?: number
  recover?: boolean
}

export type ResearchCommand =
  | StartResearchCommand
  | { action: 'retry_seat'; room: string; round: string; member: string }
  | { action: 'skip_seat'; room: string; round: string; member: string }
  | { action: 'cancel'; room: string; round: string }

export type PlanTaskDecision = 'retry' | 'drop'

/**
 * `auto` authorizes the engine to go on by itself with this plan. It counts only while the room's
 * switch is on, and only for commands from the interface: the MCP tools refuse it.
 */
export type PlanCommand =
  | {
      action: 'generate_draft'
      room: string
      repo: string
      goal: string
      test_runner: string
      auto: boolean
      /** The converged run behind the goal. Open objections in it rule out an automatic approval. */
      source_run_id?: string
    }
  | { action: 'revise_draft'; room: string; repo: string; change: string; auto: boolean }
  /** Also resumes a plan that stopped without a blocked task. */
  | { action: 'approve'; room: string; repo: string; version: number; spec_hash: string; auto: boolean }
  /** `*` retries every blocked task. Dropping needs the ID of one. */
  | {
      action: 'decide_blocked_task'
      room: string
      task_id: string
      choice: PlanTaskDecision
      note?: string
      auto: boolean
    }
  | { action: 'stop'; room: string }
  | { action: 'fast_forward_merge'; room: string; version: number }

export interface AddMemberCommand {
  action: 'add'
  room: string
  who: string
  provider: string
  role: RoleId
  model: string
  effort: EffortMode
  port: number | null
}

export type MemberCommand =
  | { action: 'auto_form_team'; room: string }
  | AddMemberCommand
  | { action: 'set_paused'; room: string; who: string; paused: boolean }
  | { action: 'remove'; room: string; who: string }
  | { action: 'change_effort'; room: string; who: string; effort: EffortMode }
  | { action: 'clear_notes'; room: string; who: string }
  | {
      action: 'import_preset'
      room: string
      preset_json: string
      activate_only_imported: boolean
    }

export type DirectoryOpenMode = 'existing' | 'create_empty_folder' | 'init_git_repo'

export type WorkspaceCommand =
  | { action: 'open_directory'; path: string; create_mode: DirectoryOpenMode }
  | { action: 'switch_room'; room: string }
  | { action: 'set_permission'; room: string; permission: WorkspacePermission }
  /** `enabled` belongs to the room, the other two to all rooms. None of them starts a plan. */
  | {
      action: 'set_auto_mode'
      room: string
      enabled?: boolean
      allow_auto_approve?: boolean
      auto_resume_quota?: boolean
    }

/**
 * Serde applies `rename_all = "snake_case"` to variant names only, so multi-word
 * fields such as `task_id` stay in snake case on the wire.
 */
export type StudioCommand =
  | { domain: 'discussion'; payload: DiscussionCommand }
  | { domain: 'research'; payload: ResearchCommand }
  | { domain: 'plan'; payload: PlanCommand }
  | { domain: 'member'; payload: MemberCommand }
  | { domain: 'workspace'; payload: WorkspaceCommand }
