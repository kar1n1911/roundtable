/** 「成员与接入」: the room's seats, adding models, team presets and external MCP setup. */
import { useEffect } from 'react'
import { useIsRoomLocked, useSnapshot, useStudio } from '../app/studio'
import { PageFrame } from '../components/PageFrame'
import { Button, Hint, Row } from '../components/ui'
import { AddMemberForm } from '../features/members/AddMemberForm'
import { McpInstaller } from '../features/members/McpInstaller'
import { MemberCard } from '../features/members/MemberCard'
import { TeamPresets } from '../features/members/TeamPresets'
import { formTeam } from '../features/members/member-info'
import { t } from '../i18n'

export function MembersPage() {
  const studio = useStudio()
  const { bridge, controller, openSettings, run } = studio
  const { peers, online } = useSnapshot()
  const busy = useIsRoomLocked()
  const locked = busy || !online
  useEffect(() => {
    void run(() => controller.loadProviders())
  }, [controller, run])
  return (
    <PageFrame wide>
      {busy && <Hint>{t('研究或计划进行中，成员配置暂不可改。')}</Hint>}
      <Row className="justify-between">
        <h2 className="text-[22px]">{t('成员 · {count}', { count: peers.length })}</h2>
        <Row>
          <Button
            variant="ghost"
            icon="gear"
            title={t('查看哪些 CLI 已连接，以及如何接入其他模型')}
            onPress={() => openSettings('providers')}
          >
            {t('接入设置')}
          </Button>
          <Button
            variant={peers.length ? 'outline' : 'primary'}
            icon="team"
            disabled={locked}
            title={t('检测本机已登录的模型并分配角色')}
            onPress={() => formTeam(studio)}
          >
            {t('自动组队')}
          </Button>
        </Row>
      </Row>
      {!peers.length && (
        <Hint>{t('还没有成员。自动组队会检测本机已登录的模型并分配角色，也可以手动添加。')}</Hint>
      )}
      <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,380px),1fr))]">
        {peers.map((member) => (
          <li key={member.who}>
            <MemberCard member={member} locked={locked} />
          </li>
        ))}
      </ul>
      <AddMemberForm locked={locked} />
      <TeamPresets locked={locked} />
      {bridge.capabilities.canInstallExternalMcp && <McpInstaller />}
    </PageFrame>
  )
}
