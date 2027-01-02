/** Resting accounts and the work that waits for them, mirroring `crates/rt-protocol/src/quota.rs`. */
export type QuotaWindow = 'five_hour' | 'weekly' | 'billing' | 'unknown'
export type QuotaSource = 'header' | 'structured' | 'message' | 'usage' | 'unknown'

export interface QuotaLimit {
  window: QuotaWindow
  /** Epoch milliseconds. Null when the provider gave no time. */
  resetAtMs: number | null
  source: QuotaSource
  /** Needs a payment, so time alone never restores it. */
  billing: boolean
}

export interface AccountCooldown extends QuotaLimit {
  /** Provider and quota pool, such as `claude/*`, `agy/gemini` or `local/1234`. */
  key: string
  provider: string
  /** Time of the next attempt. Without a known reset this is a backoff, not a promise. */
  sleepUntilMs: number
  strikes: number
}

export interface QuotaStatus {
  /** Only accounts that are resting now. */
  accounts: AccountCooldown[]
  autoResumeQuota: boolean
}

export type WaitKind = 'draft' | 'plan' | 'study' | 'converge'
export type WaitState = 'waiting' | 'resuming' | 'needs_user'

/** One entry of `metadata.quotaWaits`. */
export interface QuotaWait extends QuotaLimit {
  id: string
  room: string
  kind: WaitKind
  /** Plan version, study round or run ID. */
  target: string
  stage: string
  taskId: string | null
  who: string
  quotaKey: string
  /** Null when the work does not go on by itself. */
  resumeAtMs: number | null
  state: WaitState
  reason: string
  /** Names of the results that were kept. */
  kept: string[]
  /** Waits in a row without progress. */
  waits: number
  firstWaitMs: number
}
