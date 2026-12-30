/** Form that connects any service with an OpenAI-compatible API, or any command line tool. */
import { useId, useState } from 'react'
import { useStudio, useStudioState } from '../../app/studio'
import { Segmented, TextField } from '../../components/fields'
import { Button, Hint, Row, Warning } from '../../components/ui'
import { t } from '../../i18n'
import {
  CUSTOM_TEMPLATES,
  RESERVED_IDS,
  type CustomProviderForm,
  blankForm,
  formFromTemplate,
  idProblem,
  parseModels,
  providerId,
  toConfigureInput,
} from './custom-provider'
import { promptModeOptions } from './provider-view'

type FormChange = (changes: Partial<CustomProviderForm>) => void

interface FieldsProps {
  form: CustomProviderForm
  change: FormChange
}

function Templates({ form, onPick }: { form: CustomProviderForm; onPick(form: CustomProviderForm): void }) {
  return (
    <div className="field" role="group" aria-label={t('快速模板')}>
      <span className="field-label">{t('快速模板')}</span>
      <Row className="gap-1.5">
        {CUSTOM_TEMPLATES.filter(({ kind }) => kind === form.kind).map((template) => (
          <Button
            key={template.id}
            variant={template.id === form.templateId ? 'selected' : 'outline'}
            onPress={() => onPick(formFromTemplate(template))}
          >
            {template.message ? t(template.message) : (template.title ?? template.values.name)}
          </Button>
        ))}
      </Row>
    </div>
  )
}

function HttpFields({ form, change }: FieldsProps) {
  return (
    <TextField
      id="custom-base-url"
      className="sm:col-span-2"
      label={t('服务地址')}
      value={form.baseUrl}
      placeholder="https://example.com/v1"
      onChange={(baseUrl) => change({ baseUrl })}
    />
  )
}

function CliFields({ form, change }: FieldsProps) {
  return (
    <>
      <TextField
        id="custom-binary"
        className="sm:col-span-2"
        label={t('可执行程序或路径')}
        value={form.binaryPath}
        placeholder="/usr/local/bin/my-agent"
        onChange={(binaryPath) => change({ binaryPath })}
      />
      <div className="flex flex-col gap-1 sm:col-span-2">
        <TextField
          id="custom-args"
          label={t('参数模板')}
          value={form.argsText}
          placeholder="run -m {model} {prompt}"
          onChange={(argsText) => change({ argsText })}
        />
        <Hint>{t('用空格分隔，含空格的参数加引号。{model} 会替换成模型，{prompt} 会替换成提示词；按命令行参数传入而没写 {prompt} 时，提示词附在最后。')}</Hint>
      </div>
      <div className="field sm:col-span-2">
        <span className="field-label">{t('提示词传入方式')}</span>
        <Segmented
          className="self-start"
          label={t('提示词传入方式')}
          value={form.promptMode}
          options={promptModeOptions()}
          onChange={(promptMode) => change({ promptMode })}
        />
      </div>
      <TextField
        id="custom-key-env"
        label={t('密钥的环境变量名（可选）')}
        value={form.apiKeyEnv}
        placeholder="OPENROUTER_API_KEY"
        onChange={(apiKeyEnv) => change({ apiKeyEnv })}
      />
    </>
  )
}

interface AddCustomProviderProps {
  onAdded(id: string): void
  onCancel(): void
}

export function AddCustomProvider({ onAdded, onCancel }: AddCustomProviderProps) {
  const { notify, providers } = useStudio()
  const statuses = useStudioState((state) => state.providerStatuses)
  const listed = useStudioState((state) => state.providers)
  const [form, setForm] = useState(() => blankForm('http'))
  const titleId = useId()
  const taken = new Set([...RESERVED_IDS, ...[...statuses, ...listed].map(({ id }) => id)])
  const id = providerId(form, taken)
  // An ID that follows the name is always valid, so only a typed one needs the hint.
  const problem = form.id === null ? '' : idProblem(id, taken)
  const change: FormChange = (changes) => setForm((current) => ({ ...current, ...changes }))

  const save = async () => {
    const input = toConfigureInput(form, taken)
    await providers.create(input)
    notify(t('已添加 {name}', { name: input.label }))
    onAdded(input.id)
  }

  return (
    <section
      id="add-custom-provider"
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-card border border-accent bg-surface p-4"
    >
      <h4 id={titleId} className="text-[15px]">
        {t('添加自定义接入')}
      </h4>
      <Segmented
        className="self-start"
        label={t('接入类型')}
        value={form.kind}
        options={[
          { value: 'http', label: t('OpenAI 兼容接口') },
          { value: 'cli', label: t('自定义 CLI 工具') },
        ]}
        onChange={(kind) => setForm(blankForm(kind))}
      />
      <Templates form={form} onPick={setForm} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          id="custom-name"
          label={t('显示名称')}
          value={form.name}
          maxLength={48}
          onChange={(name) => change({ name })}
        />
        <TextField
          id="custom-id"
          label={t('标识 ID')}
          value={form.id ?? (form.name.trim() ? id : '')}
          placeholder={t('按名称自动生成')}
          maxLength={32}
          onChange={(value) => change({ id: value })}
        />
        {problem && (
          <div className="sm:col-span-2" role="alert">
            <Warning>{problem}</Warning>
          </div>
        )}
        <div className="flex flex-col gap-1 sm:col-span-2">
          <TextField
            id="custom-company"
            label={t('厂商分组')}
            value={form.company}
            placeholder={form.name.trim() || t('留空则与名称相同')}
            maxLength={48}
            onChange={(company) => change({ company })}
          />
          <Hint>{t('不同分组的模型可以互相复核。同一家的模型请填同一个分组。')}</Hint>
        </div>
        {form.kind === 'http' ? (
          <HttpFields form={form} change={change} />
        ) : (
          <CliFields form={form} change={change} />
        )}
        <TextField
          id="custom-key"
          type="password"
          className={form.kind === 'http' ? 'sm:col-span-2' : ''}
          label={t('API 密钥（可选）')}
          value={form.apiKey}
          placeholder={form.kind === 'http' ? t('本机服务通常不需要') : ''}
          onChange={(apiKey) => change({ apiKey })}
        />
        <TextField
          id="custom-models"
          label={t('模型列表（可选，用逗号分隔）')}
          value={form.modelsText}
          placeholder={form.kind === 'http' ? t('留空则向服务查询') : 'model-a, model-b'}
          onChange={(modelsText) => change({ modelsText })}
        />
        <TextField
          id="custom-default-model"
          label={t('默认使用的模型')}
          value={form.defaultModel}
          placeholder={t('可以稍后再选')}
          suggestions={parseModels(form.modelsText)}
          onChange={(defaultModel) => change({ defaultModel })}
        />
      </div>
      <Row className="justify-end">
        <Button onPress={onCancel}>{t('取消')}</Button>
        <Button variant="primary" onPress={save}>
          {t('保存并检测')}
        </Button>
      </Row>
    </section>
  )
}
