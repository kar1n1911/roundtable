/** Settings page for tools that call Roundtable, the opposite direction of the providers page. */
import { useStudio } from '../../app/studio'
import { Card, Hint } from '../../components/ui'
import { t } from '../../i18n'
import { McpInstaller } from '../members/McpInstaller'
import { CopyableText } from './CopyableText'

const MCP_COMMAND = 'roundtable mcp'

export function McpSettings() {
  const { bridge } = useStudio()
  if (bridge.capabilities.canInstallExternalMcp) return <McpInstaller />
  return (
    <Card className="flex flex-col gap-3">
      <Hint>{t('Orca 插件已自带圆桌的 MCP 服务，不需要另外接入。')}</Hint>
      <Hint>{t('其他工具可以把下面的命令登记为 stdio MCP 服务：')}</Hint>
      <CopyableText text={MCP_COMMAND} label={t('复制命令')} />
    </Card>
  )
}
