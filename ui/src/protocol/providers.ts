/** Connection state of the model providers, as `providers.status` reports it. */
export type ProviderConnectionState =
  | 'connected'
  | 'needs_auth'
  | 'not_installed'
  | 'unreachable'
  | 'disabled'

/** How a custom CLI receives the prompt. */
export type PromptMode = 'stdin' | 'arg'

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
  /** Added by the user, who may also remove it. */
  isCustom: boolean
  /** Arguments of a custom CLI. `{model}` and `{prompt}` are filled in by the engine. */
  args: string[]
  promptMode: PromptMode
  /** Environment variable that passes the API key to a custom CLI. */
  apiKeyEnv: string | null
  /** Model IDs entered by hand. `models` contains them as well. */
  customModels: string[]
}

/** Omitted fields stay as they are. Null returns a field to its default. */
export interface ConfigureProviderInput {
  id: string
  /** Creates the provider when the ID is new. */
  custom?: boolean
  label?: string
  /** Vendor group. Work is reviewed across groups. */
  company?: string
  kind?: 'http' | 'cli'
  args?: string[]
  promptMode?: PromptMode
  apiKeyEnv?: string | null
  customModels?: string[]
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
