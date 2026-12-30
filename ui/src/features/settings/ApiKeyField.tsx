/** An optional API key. The page only ever gets the masked form of a saved one. */
import { type FormEvent, useId, useState } from 'react'
import { useStudio } from '../../app/studio'
import { Button } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderStatus } from '../../protocol/types'

export function ApiKeyField({ provider }: { provider: ProviderStatus }) {
  const { providers, run } = useStudio()
  const id = useId()
  const [key, setKey] = useState('')
  const save = async () => {
    await providers.configure(provider.id, { apiKey: key.trim() })
    setKey('')
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (key.trim()) void run(save)
  }
  return (
    <form className="field" onSubmit={submit}>
      <label className="field-label" htmlFor={id}>
        {t('API 密钥（可选）')}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          name="apiKey"
          type="password"
          className="input min-w-0 flex-1 basis-48 font-mono text-[12.5px]"
          value={key}
          placeholder={provider.hasApiKey ? (provider.maskedApiKey ?? t('已保存')) : t('未设置')}
          autoComplete="new-password"
          onChange={(event) => setKey(event.target.value)}
        />
        <Button disabled={!key.trim()} onPress={save}>
          {t('保存密钥')}
        </Button>
        {provider.hasApiKey && (
          <Button variant="danger" onPress={() => providers.configure(provider.id, { clearApiKey: true })}>
            {t('清除')}
          </Button>
        )}
      </div>
    </form>
  )
}
