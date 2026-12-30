/** What to do about a provider that is not connected. */
import type { ReactNode } from 'react'
import { useStudio } from '../../app/studio'
import { Button, Hint, Row, Warning } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderStatus } from '../../protocol/types'
import { engineText } from '../../state/errors'
import { CopyableText } from './CopyableText'
import { LOCAL_ENDPOINTS, diagnosticText } from './provider-view'

/** Points the local provider at one of the common servers. */
export function EndpointPresets({ provider }: { provider: ProviderStatus }) {
  const { providers } = useStudio()
  return LOCAL_ENDPOINTS.map(({ name, port, url }) => (
    <Button
      key={port}
      variant={provider.endpoint?.includes(`:${port}`) ? 'selected' : 'outline'}
      title={url}
      onPress={() => providers.configure(provider.id, { baseUrl: url })}
    >
      {`${name} · ${port}`}
    </Button>
  ))
}

function steps(provider: ProviderStatus): ReactNode {
  const { binaryPath, installHint, kind, loginCommand } = provider
  switch (provider.state) {
    case 'needs_auth':
      if (provider.isCustom) return <Hint>{t('需要有效的 API 密钥。展开后填写并保存。')}</Hint>
      return (
        <>
          <Hint>
            {!loginCommand
              ? t('还没有登录，圆桌目前没有它的登录命令。')
              : t('已找到 {path}，还没有登录。在终端运行下面的命令，完成后点「重新检测」。', {
                  path: binaryPath ?? engineText(provider.label),
                })}
          </Hint>
          {loginCommand && <CopyableText text={loginCommand} label={t('复制登录命令')} />}
        </>
      )
    case 'not_installed':
      return (
        <>
          <Hint>{t('没有找到这个程序。安装后点「重新检测」；装在 PATH 之外时，展开后填写程序路径。')}</Hint>
          {installHint && <CopyableText text={installHint} label={t('复制安装方法')} />}
        </>
      )
    case 'unreachable':
      if (kind !== 'http') return <Hint>{t('程序没有及时响应。可以点「重新检测」再试一次。')}</Hint>
      return (
        <>
          <Hint>
            {provider.isCustom
              ? t('{endpoint} 没有正常响应。请检查地址、密钥和服务状态，再点「重新检测」。', {
                  endpoint: provider.endpoint,
                })
              : provider.endpoint
              ? t('{endpoint} 没有响应。启动服务后点「重新检测」。', { endpoint: provider.endpoint })
              : t('服务没有响应。启动后点「重新检测」。')}
          </Hint>
          {!provider.isCustom && (
            <Row>
              <EndpointPresets provider={provider} />
            </Row>
          )}
        </>
      )
    default:
      return null
  }
}

export function ProviderNextStep({ provider }: { provider: ProviderStatus }) {
  const { providers } = useStudio()
  const diagnostic = diagnosticText(provider)
  return (
    <div className="flex flex-col gap-2 px-3 pb-3 sm:pl-9">
      {provider.state === 'disabled' ? (
        <Row className="justify-between">
          <Hint>{t('已停用，圆桌不会调用它。')}</Hint>
          <Button onPress={() => providers.configure(provider.id, { enabled: true })}>{t('启用')}</Button>
        </Row>
      ) : (
        steps(provider)
      )}
      {diagnostic && <Warning>{diagnostic}</Warning>}
    </div>
  )
}
