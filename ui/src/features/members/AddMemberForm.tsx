/** Form that adds one seat: provider, model, role and reasoning effort. */
import { useState } from 'react'
import { useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { SelectField, TextField } from '../../components/fields'
import { Button, Card, Hint, Row } from '../../components/ui'
import type { ModelCatalog, ProviderInfo, RoleId, RoomSnapshot } from '../../protocol/types'
import { engineText, errorMessage } from '../../state/errors'
import { ROLE_LABELS, effortFromKey, effortKey, effortOptions } from '../labels'
import { t } from '../../i18n'

const LOCAL_PROVIDER = 'local'
/** Binding an Orca session needs a session ID, which the `add` command does not carry. */
const UNADDABLE_PROVIDER = 'orca-session'
const DEFAULT_LOCAL_PORT = '11434'
const roleOptions = () => Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }))

function nextFreeName(base: string, snapshot: RoomSnapshot): string {
  const taken = new Set(snapshot.peers.map((member) => member.who.toLowerCase()))
  let candidate = base
  for (let suffix = 2; taken.has(candidate.toLowerCase()); suffix += 1) {
    candidate = `${base}-${suffix}`
  }
  return candidate
}

function parsePort(text: string): number {
  const port = Number(text)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(t('请填写 1–65535 的端口'))
  }
  return port
}

/** The parent gives each provider its own instance, so no answer lands on the wrong one. */
function ProviderForm({ provider, locked }: { provider: ProviderInfo; locked: boolean }) {
  const { bridge, controller } = useStudio()
  const snapshot = useSnapshot()
  const [model, setModel] = useState('')
  const [role, setRole] = useState<string>(provider.defaultRole)
  const [effort, setEffort] = useState(() => effortKey(provider.defaultEffort))
  const [portText, setPortText] = useState(DEFAULT_LOCAL_PORT)
  const [name, setName] = useState('')
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null)
  const isLocal = provider.id === LOCAL_PROVIDER
  const suggestedName = nextFreeName(provider.id, snapshot)

  async function loadModels(): Promise<void> {
    const port = isLocal ? parsePort(portText) : undefined
    try {
      setCatalog(await bridge.request('providers.models', { provider: provider.id, port }))
    } catch (error) {
      setCatalog({ ids: [], source: errorMessage(error) })
    }
  }

  async function addMember(): Promise<void> {
    const modelId = model.trim()
    if (isLocal && !modelId) throw new Error(t('请填写本机服务中的模型 ID'))
    await controller.execute({
      domain: 'member',
      payload: {
        action: 'add',
        room: snapshot.room,
        who: name.trim() || suggestedName,
        provider: provider.id,
        role: role as RoleId,
        model: modelId,
        effort: effortFromKey(effort),
        port: isLocal ? parsePort(portText) : null,
      },
    })
    setName('')
  }

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField id="member-role" label={t('角色')} value={role} options={roleOptions()} onChange={setRole} />
        <SelectField
          id="member-effort"
          label={t('思考等级')}
          value={effort}
          options={effortOptions(catalog?.efforts?.[model.trim()])}
          onChange={setEffort}
        />
        {isLocal && (
          <TextField id="member-port" label={t('127.0.0.1 端口')} value={portText} onChange={setPortText} />
        )}
        <TextField
          id="member-model"
          label={t('模型 ID')}
          value={model}
          placeholder={isLocal ? t('必填') : t('留空使用默认模型')}
          suggestions={catalog?.ids}
          onChange={setModel}
        />
        <TextField
          id="member-name"
          label={t('成员名（可选）')}
          value={name}
          placeholder={suggestedName}
          maxLength={48}
          onChange={setName}
        />
      </div>
      <Hint>{t('自动档最多用到「高」，更高等级需手动选择。添加后不会立即调用模型。')}</Hint>
      <Row>
        <Button variant="primary" icon="plus" disabled={locked} onPress={addMember}>
          {t('添加成员')}
        </Button>
        <Button icon="download" onPress={loadModels}>
          {t('读取模型列表')}
        </Button>
        {catalog && (
          <span className="text-xs text-muted">
            {catalog.ids.length > 0 && t('{count} 个模型 · ', { count: catalog.ids.length })}
            {engineText(catalog.source)}
          </span>
        )}
      </Row>
    </>
  )
}

export function AddMemberForm({ locked }: { locked: boolean }) {
  const allProviders = useStudioState((state) => state.providers)
  const [selectedId, setSelectedId] = useState('')
  const providers = allProviders.filter(({ id }) => id !== UNADDABLE_PROVIDER)
  const provider = providers.find(({ id }) => id === selectedId) ?? providers[0]
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-[17px]">{t('添加成员')}</h3>
      {provider ? (
        <>
          <SelectField
            id="member-provider"
            label={t('模型入口')}
            value={provider.id}
            options={providers.map(({ id, label }) => ({ value: id, label: engineText(label) }))}
            onChange={setSelectedId}
          />
          <ProviderForm key={provider.id} provider={provider} locked={locked} />
        </>
      ) : (
        <Hint>{t('正在读取可用的模型入口…')}</Hint>
      )}
    </Card>
  )
}
