/** The expanded part of a provider: what was found, a live test and the settings. */
import type { ReactNode } from 'react'
import { useStudio } from '../../app/studio'
import { Checkbox } from '../../components/fields'
import { Button, Hint, Row, Warning } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderStatus } from '../../protocol/types'
import { engineText } from '../../state/errors'
import { ApiKeyField } from './ApiKeyField'
import { CommandFields, IdentityFields, ManualModelsField, RemoveProvider } from './CustomSettings'
import { ModelChips } from './ModelChips'
import { EndpointPresets } from './ProviderNextStep'
import { SavedField } from './SavedField'
import { expiryView, isConnected } from './provider-view'

function Fact({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="field-label">{label}</dt>
      <dd className={`break-words select-text ${mono ? 'font-mono text-[12.5px]' : ''}`}>
        {children || <span className="text-muted">{t('未检测到')}</span>}
      </dd>
    </div>
  )
}

function Diagnostics({ provider }: { provider: ProviderStatus }) {
  const { kind, binaryPath, version, authMethod, account, expiresAt, endpoint } = provider
  // Only the built-in CLIs have a login Roundtable knows about.
  const hasLogin = kind !== 'http' && !provider.isCustom
  const expiry = expiresAt ? expiryView(expiresAt) : null
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {kind === 'cli' && (
        <>
          <Fact label={t('程序路径')} mono>
            {binaryPath}
          </Fact>
          <Fact label={t('版本')} mono>
            {version}
          </Fact>
        </>
      )}
      {(hasLogin || authMethod) && (
        <Fact label={t('登录方式')}>{authMethod && engineText(authMethod)}</Fact>
      )}
      {(hasLogin || account) && <Fact label={t('账号')}>{account}</Fact>}
      {expiry && (
        <Fact label={t('登录有效期')}>
          <span className={expiry.isPast ? 'text-warn' : ''}>
            {expiry.isPast ? t('{time}（已过期）', { time: expiry.text }) : expiry.text}
          </span>
        </Fact>
      )}
      {(kind === 'http' || endpoint) && (
        <Fact label={t('服务地址')} mono>
          {endpoint}
        </Fact>
      )}
    </dl>
  )
}

function Settings({ provider }: { provider: ProviderStatus }) {
  const { providers, run } = useStudio()
  const { id, kind, isCustom } = provider
  return (
    <>
      {isCustom && <IdentityFields provider={provider} />}
      <SavedField
        name="defaultModel"
        label={t('默认使用的模型')}
        saved={provider.defaultModel}
        placeholder={t('留空使用该入口自己的默认模型')}
        suggestions={provider.models}
        resetLabel={t('恢复默认')}
        onSave={(defaultModel) => providers.configure(id, { defaultModel })}
      />
      <ModelChips provider={provider} />
      {/* A daemon from before custom providers does not send the list. */}
      {(isCustom || id === 'local') && provider.customModels && (
        <ManualModelsField provider={provider} />
      )}
      {kind === 'cli' && (
        <SavedField
          name="binaryPath"
          label={isCustom ? t('可执行程序或路径') : t('自定义程序路径')}
          saved={provider.binaryPath ?? ''}
          placeholder={`/opt/homebrew/bin/${id}`}
          required={isCustom}
          resetLabel={isCustom ? undefined : t('改回从 PATH 查找')}
          onSave={(binaryPath) => providers.configure(id, { binaryPath })}
        />
      )}
      {isCustom && kind === 'cli' && <CommandFields provider={provider} />}
      {kind === 'http' && (
        <SavedField
          name="baseUrl"
          label={t('服务地址')}
          saved={provider.endpoint ?? ''}
          placeholder="http://127.0.0.1:1234/v1"
          required={isCustom}
          resetLabel={isCustom ? undefined : t('恢复默认')}
          onSave={(baseUrl) => providers.configure(id, { baseUrl })}
        >
          {!isCustom && (
            <Row className="pt-1">
              <EndpointPresets provider={provider} />
            </Row>
          )}
        </SavedField>
      )}
      {(kind !== 'oauth' || provider.hasApiKey) && <ApiKeyField provider={provider} />}
      <Row className="justify-between">
        <Checkbox
          label={t('启用这个入口')}
          checked={provider.enabled}
          onChange={(enabled) => void run(() => providers.configure(id, { enabled }))}
        />
        {isCustom && <RemoveProvider provider={provider} />}
      </Row>
    </>
  )
}

interface ProviderDetailProps {
  provider: ProviderStatus
  testing: boolean
  onTest(): Promise<void>
}

export function ProviderDetail({ provider, testing, onTest }: ProviderDetailProps) {
  const connected = isConnected(provider)
  return (
    <div className="flex flex-col gap-4 border-t border-line px-3 py-4 sm:px-9">
      <Diagnostics provider={provider} />
      {/* The row shows the diagnostic of a provider that is not connected. */}
      {connected && provider.diagnostic && <Warning>{engineText(provider.diagnostic)}</Warning>}
      {!connected && provider.enabled && (
        <Row>
          <Button disabled={testing} onPress={onTest}>
            {testing ? t('测试中…') : t('测试连接')}
          </Button>
          <Hint>{t('发送一条很短的消息，会消耗少量额度')}</Hint>
        </Row>
      )}
      <Settings provider={provider} />
    </div>
  )
}
