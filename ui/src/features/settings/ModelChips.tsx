/** Which of a provider's models are offered. A click hides or shows one. */
import { useState } from 'react'
import { useStudio } from '../../app/studio'
import { Hint } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderStatus } from '../../protocol/types'
import { toggledModel } from './provider-view'

function ModelChip({ provider, model }: { provider: ProviderStatus; model: string }) {
  const { providers, run } = useStudio()
  const [pending, setPending] = useState(false)
  const visible = !provider.disabledModels.includes(model)
  const toggle = async () => {
    if (pending) return
    setPending(true)
    await run(() =>
      providers.configure(provider.id, (current) => ({ disabledModels: toggledModel(current, model) })),
    )
    setPending(false)
  }
  return (
    <button
      type="button"
      className="model-chip"
      data-model={model}
      aria-pressed={visible}
      aria-busy={pending}
      title={visible ? t('点击隐藏') : t('点击显示')}
      onClick={toggle}
    >
      {model}
    </button>
  )
}

export function ModelChips({ provider }: { provider: ProviderStatus }) {
  const { models } = provider
  return (
    <div className="field" role="group" aria-label={t('可选模型')}>
      <span className="field-label">{t('可选模型')}</span>
      {models.length ? (
        <div className="flex flex-wrap gap-1.5">
          {models.map((model) => (
            <ModelChip key={model} provider={provider} model={model} />
          ))}
        </div>
      ) : (
        <Hint>{t('这个入口没有提供模型列表，可以直接填写模型 ID。')}</Hint>
      )}
    </div>
  )
}
