/** One provider: its state in a row, the next step to connect it, and its settings below. */
import { useEffect, useState } from 'react'
import { useStudio, useStudioState } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Badge, Button } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderStatus, ProviderTestResult } from '../../protocol/types'
import { engineText, errorMessage } from '../../state/errors'
import { accountsOf, cooldownText } from '../quota/quota-text'
import { joinParts } from '../labels'
import { ProviderDetail } from './ProviderDetail'
import { ProviderNextStep } from './ProviderNextStep'
import { TestResult } from './TestResult'
import { isConnected, stateLabel, versionLabel, visibleModelCount } from './provider-view'

function useProviderTest(provider: ProviderStatus) {
  const { providers } = useStudio()
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<ProviderTestResult | null>(null)
  const { id, enabled, binaryPath, endpoint, defaultModel, maskedApiKey } = provider
  const command = JSON.stringify([provider.args, provider.promptMode, provider.apiKeyEnv])
  // A result says nothing about other settings than those it was made with.
  useEffect(
    () => setResult(null),
    [enabled, binaryPath, endpoint, defaultModel, maskedApiKey, command],
  )
  const test = async () => {
    if (testing) return
    setTesting(true)
    setResult(null)
    try {
      setResult(await providers.test(id))
    } catch (error) {
      setResult({ ok: false, latencyMs: 0, model: '', reply: '', error: errorMessage(error) })
    }
    setTesting(false)
  }
  return { testing, result, test }
}

function Summary({ provider }: { provider: ProviderStatus }) {
  const { authMethod, account, version, models } = provider
  const login = isConnected(provider) && joinParts(authMethod && engineText(authMethod), account)
  const count = visibleModelCount(provider)
  const text = joinParts(
    login,
    versionLabel(version),
    models.length > 0 && t('{count} 个可用模型', { count }),
  )
  return text ? <span className="text-xs break-words text-muted">{text}</span> : null
}

interface ProviderCardProps {
  provider: ProviderStatus
  expanded: boolean
  onToggle(): void
}

export function ProviderCard({ provider, expanded, onToggle }: ProviderCardProps) {
  const { testing, result, test } = useProviderTest(provider)
  const resting = accountsOf(useStudioState((state) => state.restingAccounts), provider.id)
  const connected = isConnected(provider)
  const detailId = `provider-detail-${provider.id}`
  const company = provider.company === 'OpenAi' ? 'OpenAI' : engineText(provider.company)
  const tone = connected ? 'good' : provider.state === 'disabled' ? 'neutral' : 'warn'
  return (
    <section
      data-provider={provider.id}
      data-state={provider.state}
      className="rounded-card border border-line bg-surface"
    >
      <div className="flex items-center gap-2 pr-3">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left"
          aria-expanded={expanded}
          aria-controls={expanded ? detailId : undefined}
          onClick={onToggle}
        >
          <span className={`text-muted ${expanded ? '' : '-rotate-90'}`}>
            <Icon name="chevronDown" size={12} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <strong className="font-medium">{engineText(provider.label)}</strong>
              {company && <Badge>{company}</Badge>}
              {provider.isCustom && <Badge tone="info">{t('自定义')}</Badge>}
              <Badge tone={tone}>
                <span className="size-1.5 rounded-full bg-current" />
                {stateLabel(provider)}
              </Badge>
              {resting.map((account) => (
                <Badge key={account.key} tone={account.billing ? 'warn' : 'neutral'}>
                  {cooldownText(account)}
                </Badge>
              ))}
            </span>
            <Summary provider={provider} />
          </span>
        </button>
        {connected && (
          <Button title={t('发送一条很短的消息，会消耗少量额度')} disabled={testing} onPress={test}>
            {testing ? t('测试中…') : t('测试连接')}
          </Button>
        )}
      </div>
      {(testing || result) && <TestResult testing={testing} result={result} />}
      {!connected && <ProviderNextStep provider={provider} />}
      {expanded && (
        <div id={detailId}>
          <ProviderDetail provider={provider} testing={testing} onTest={test} />
        </div>
      )}
    </section>
  )
}
