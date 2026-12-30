/** What the settings and the title bar say about a provider. Pure functions only. */
import { getActiveLocale, localizedLabels, t } from '../../i18n'
import type { PromptMode, ProviderConnectionState, ProviderStatus } from '../../protocol/types'
import { engineText } from '../../state/errors'
import type { ProviderCheck } from '../../state/store'

const STATE_LABELS = localizedLabels<ProviderConnectionState>({
  connected: '已连接',
  needs_auth: '待登录',
  not_installed: '未安装',
  unreachable: '未启动',
  disabled: '已停用',
})

export function stateLabel({ kind, state }: ProviderStatus): string {
  // A CLI is not a server that has to be started; it just did not answer the check in time.
  if (state === 'unreachable' && kind !== 'http') return t('没有响应')
  return STATE_LABELS[state] ?? state
}

/** The state already says that a login is missing, so the engine's sentence would repeat it. */
export function diagnosticText({ state, diagnostic }: ProviderStatus): string {
  if (!diagnostic || (state === 'needs_auth' && diagnostic.startsWith('未登录'))) return ''
  return engineText(diagnostic)
}

export function promptModeOptions(): { value: PromptMode; label: string }[] {
  return [
    { value: 'stdin', label: t('标准输入（stdin）') },
    { value: 'arg', label: t('命令行参数') },
  ]
}

/** Ports the two common local servers listen on by default. */
export const LOCAL_ENDPOINTS = [
  { name: 'Ollama', port: 11434 },
  { name: 'LM Studio', port: 1234 },
].map(({ name, port }) => ({ name, port, url: `http://127.0.0.1:${port}/v1` }))

const SHORT_NAMES: Readonly<Record<string, string>> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Gemini',
  local: 'Local',
  chatgpt: 'ChatGPT',
}

export function shortName({ id, label }: ProviderStatus): string {
  return SHORT_NAMES[id] ?? engineText(label)
}

export function isConnected(provider: ProviderStatus): boolean {
  return provider.state === 'connected'
}

/** CLIs report more than the number, such as `2.1.358 (Claude Code)`. */
export function versionLabel(version: string | null): string {
  const number = version?.match(/\d+(?:\.\d+)+[\w.-]*/)?.[0]
  return number ? `v${number}` : (version ?? '')
}

export function visibleModelCount({ models, disabledModels }: ProviderStatus): number {
  return models.filter((model) => !disabledModels.includes(model)).length
}

export function toggledModel({ disabledModels }: ProviderStatus, model: string): string[] {
  return disabledModels.includes(model)
    ? disabledModels.filter((entry) => entry !== model)
    : [...disabledModels, model]
}

export interface ExpiryView {
  text: string
  isPast: boolean
}

export function expiryView(expiresAt: string, now = Date.now()): ExpiryView {
  const date = new Date(expiresAt)
  if (Number.isNaN(date.getTime())) return { text: expiresAt, isPast: false }
  const text = date.toLocaleString(getActiveLocale() === 'zh' ? 'zh-CN' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  return { text, isPast: date.getTime() < now }
}

export interface PillView {
  tone: 'good' | 'warn' | 'neutral'
  text: string
  /** One line per connected provider. */
  detail: string
  count: number
}

export function pillView(providers: ProviderStatus[], check: ProviderCheck): PillView {
  const connected = providers.filter(isConnected)
  const count = connected.length
  if (count) {
    const names = connected.map(shortName).join(' · ')
    const lines = connected.map((provider) =>
      [engineText(provider.label), versionLabel(provider.version)].filter(Boolean).join(' '),
    )
    const text = count > 2 ? t('{count} 个已连接', { count }) : names
    return { tone: 'good', text, detail: lines.join('\n'), count }
  }
  if (check.failure) {
    return { tone: 'warn', text: t('无法检测 CLI'), detail: check.failure, count }
  }
  if (!check.checked) return { tone: 'neutral', text: t('正在检测 CLI'), detail: '', count }
  return { tone: 'warn', text: t('未连接 CLI'), detail: t('打开设置，查看如何登录或安装'), count }
}
