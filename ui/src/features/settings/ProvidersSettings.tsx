/** Settings page: which models Roundtable can reach, and how to connect the others. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useStudio, useStudioState } from '../../app/studio'
import { Button, Hint, ResourceStatus, Row } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderStatus } from '../../protocol/types'
import { AddCustomProvider } from './AddCustomProvider'
import { ProviderCard } from './ProviderCard'
import { isConnected } from './provider-view'

function SectionTitle({ children }: { children: ReactNode }) {
  return <h4 className="section-label pt-3 first:pt-0">{children}</h4>
}

export function ProvidersSettings() {
  const { providers: controller, quota } = useStudio()
  const revision = useStudioState((state) => state.roomRevision)
  const providers = useStudioState((state) => state.providerStatuses)
  const { checking, checked, failure } = useStudioState((state) => state.providerCheck)
  const [expandedId, setExpandedId] = useState('')
  const [adding, setAdding] = useState(false)
  const [addedId, setAddedId] = useState('')
  const list = useRef<HTMLDivElement>(null)
  // An account that runs out or returns changes the room that uses it.
  useEffect(() => void quota.loadStatus(), [quota, revision])
  useEffect(() => {
    if (addedId) list.current?.querySelector(`[data-provider="${addedId}"]`)?.scrollIntoView()
  }, [addedId])
  const showAdded = (id: string) => {
    setAdding(false)
    setExpandedId(id)
    setAddedId(id)
  }
  const connected = providers.filter(isConnected)
  const others = providers.filter((provider) => !isConnected(provider))
  const card = (provider: ProviderStatus) => (
    <ProviderCard
      key={provider.id}
      provider={provider}
      expanded={provider.id === expandedId}
      onToggle={() => setExpandedId(provider.id === expandedId ? '' : provider.id)}
    />
  )
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">
          {checked
            ? t('已连接 {n} / {total} 个模型入口', { n: connected.length, total: providers.length })
            : checking && t('正在检测本机的 CLI 和登录状态…')}
        </p>
        <Row>
          {checked && !adding && (
            <Button icon="plus" onPress={() => setAdding(true)}>
              {t('添加自定义接入')}
            </Button>
          )}
          <Button icon="refresh" disabled={checking} onPress={() => controller.refresh(true)}>
            {checking ? t('检测中…') : t('重新检测')}
          </Button>
        </Row>
      </div>
      {adding && <AddCustomProvider onAdded={showAdded} onCancel={() => setAdding(false)} />}
      {failure && <ResourceStatus failure={failure} loadingText="" retry={() => void controller.refresh(true)} />}
      {/* One flat list, so a card keeps its state when it moves to the other section. */}
      {checked && (
        <div ref={list} className="flex flex-col gap-2">
          {[
            <SectionTitle key="section:connected">{t('已连接')}</SectionTitle>,
            !connected.length && (
              <Hint key="section:none">{t('还没有连接任何模型。按下面的提示登录或安装其中一个即可开始。')}</Hint>
            ),
            ...connected.map(card),
            others.length > 0 && (
              <SectionTitle key="section:others">{t('可接入与未连接')}</SectionTitle>
            ),
            ...others.map(card),
          ]}
        </div>
      )}
    </div>
  )
}
