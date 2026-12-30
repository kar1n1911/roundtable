/** Settings only a custom provider has, and the models entered by hand. */
import { useStudio } from '../../app/studio'
import { Segmented } from '../../components/fields'
import { Button, Hint } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderStatus } from '../../protocol/types'
import { SavedField } from './SavedField'
import { formatArgs, parseArgs, parseModels } from './custom-provider'
import { promptModeOptions } from './provider-view'

export function ManualModelsField({ provider }: { provider: ProviderStatus }) {
  const { providers } = useStudio()
  return (
    <SavedField
      name="customModels"
      label={t('手动添加的模型（用逗号分隔）')}
      saved={provider.customModels.join(', ')}
      placeholder="model-a, model-b"
      onSave={(text) => providers.configure(provider.id, { customModels: parseModels(text ?? '') })}
    />
  )
}

export function IdentityFields({ provider }: { provider: ProviderStatus }) {
  const { providers } = useStudio()
  const { id, label, company } = provider
  return (
    <>
      <SavedField
        name="label"
        label={t('显示名称')}
        saved={label}
        required
        onSave={(value) => providers.configure(id, { label: value ?? label })}
      />
      <SavedField
        name="company"
        label={t('厂商分组')}
        saved={company}
        required
        onSave={(value) => providers.configure(id, { company: value ?? company })}
      >
        <Hint>{t('不同分组的模型可以互相复核。同一家的模型请填同一个分组。')}</Hint>
      </SavedField>
    </>
  )
}

export function CommandFields({ provider }: { provider: ProviderStatus }) {
  const { providers } = useStudio()
  const { id, args, promptMode, apiKeyEnv } = provider
  return (
    <>
      <SavedField
        name="args"
        label={t('参数模板')}
        saved={formatArgs(args)}
        placeholder="run -m {model} {prompt}"
        onSave={async (text) => providers.configure(id, { args: parseArgs(text ?? '') })}
      >
        <Hint>{t('用空格分隔，含空格的参数加引号。{model} 会替换成模型，{prompt} 会替换成提示词；按命令行参数传入而没写 {prompt} 时，提示词附在最后。')}</Hint>
      </SavedField>
      <div className="field">
        <span className="field-label">{t('提示词传入方式')}</span>
        <Segmented
          className="self-start"
          label={t('提示词传入方式')}
          value={promptMode}
          options={promptModeOptions()}
          onChange={(value) => providers.configure(id, { promptMode: value })}
        />
      </div>
      <SavedField
        name="apiKeyEnv"
        label={t('密钥的环境变量名（可选）')}
        saved={apiKeyEnv ?? ''}
        placeholder="OPENROUTER_API_KEY"
        onSave={(value) => providers.configure(id, { apiKeyEnv: value })}
      />
    </>
  )
}

export function RemoveProvider({ provider }: { provider: ProviderStatus }) {
  const { confirm, notify, providers } = useStudio()
  const name = provider.label
  const ask = () =>
    confirm({
      message: t('移除 {name}？它的设置和密钥会被删除，使用它的成员将无法回应。', { name }),
      confirmLabel: t('移除此接入'),
      tone: 'danger',
      onConfirm: async () => {
        await providers.remove(provider.id)
        notify(t('已移除 {name}', { name }))
      },
    })
  return (
    <Button variant="danger" icon="trash" onPress={ask}>
      {t('移除此接入')}
    </Button>
  )
}
