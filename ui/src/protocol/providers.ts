/** Connection state of the model providers, as `providers.status` reports it. */
export type ProviderConnectionState =
  | 'connected'
  | 'needs_auth'
  | 'not_installed'
  | 'unreachable'
  | 'disabled'

export interface ProviderStatus {
  id: string
  label: string
  company: string
  kind: 'cli' | 'http' | 'oauth'
  enabled: boolean
  state: ProviderConnectionState
  installed: boolean
  authenticated: boolean
  binaryPath: string | null
  version: string | null
  authMethod: string | null
  account: string | null
  expiresAt: string | null
  endpoint: string | null
  hasApiKey: boolean
  /** The key itself never leaves the engine. */
  maskedApiKey: string | null
  defaultModel: string
  models: string[]
  disabledModels: string[]
  loginCommand: string | null
  installHint: string
  diagnostic: string | null
}

/** Omitted fields stay as they are. Null returns a field to its default. */
export interface ConfigureProviderInput {
  id: string
  enabled?: boolean
  binaryPath?: string | null
  defaultModel?: string | null
  baseUrl?: string | null
  apiKey?: string | null
  clearApiKey?: boolean
  disabledModels?: string[]
}

export interface ProviderTestResult {
  ok: boolean
  latencyMs: number
  model: string
  reply: string
  error: string | null
}
