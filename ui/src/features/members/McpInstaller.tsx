/** Registers Roundtable's MCP server with other coding tools. */
import { useState } from 'react'
import { useAsyncResource, useStudio } from '../../app/studio'
import { Badge, Button, Card, Hint, ResourceStatus, Row } from '../../components/ui'
import type { McpTargetInfo } from '../../protocol/types'
import { t } from '../../i18n'

export function McpInstaller() {
  const { bridge, confirm, notify } = useStudio()
  const [updated, setUpdated] = useState<McpTargetInfo[] | null>(null)
  const detected = useAsyncResource('mcp.targets', () => bridge.request('mcp.targets', {}))
  const targets = updated ?? detected.data?.targets

  const askToInstall = ({ id, label, configPath }: McpTargetInfo) =>
    confirm({
      message: t('把圆桌的 MCP 配置写入 {configPath}？', { configPath }),
      confirmLabel: t('写入配置'),
      onConfirm: async () => {
        setUpdated((await bridge.request('mcp.install', { target: id })).targets)
        notify(t('已接入 {label}，重启该工具后生效', { label }))
      },
    })

  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-[17px]">{t('外部 IDE MCP 一键接入')}</h3>
      <Hint>{t('接入后可在这些工具里提想法、读结果。批准计划和合并仍只能由你在这里决定。')}</Hint>
      {!targets && (
        <ResourceStatus
          failure={detected.failure}
          loadingText={t('正在检测本机的编辑器和命令行…')}
          retry={detected.retry}
        />
      )}
      {targets?.length === 0 && <Hint>{t('没有检测到可接入的工具。')}</Hint>}
      <ul>
        {targets?.map((target) => (
          <li key={target.id}>
            <Row className="border-t border-line py-2">
              <strong className="font-medium">{target.label}</strong>
              <Badge tone={target.installed ? 'good' : 'neutral'}>
                {target.installed ? t('已接入') : t('未接入')}
              </Badge>
              <code className="min-w-0 flex-1 truncate text-xs text-muted" title={target.configPath}>
                {target.configPath}
              </code>
              {!target.installed && <Button onPress={() => askToInstall(target)}>{t('一键接入')}</Button>}
            </Row>
          </li>
        ))}
      </ul>
    </Card>
  )
}
