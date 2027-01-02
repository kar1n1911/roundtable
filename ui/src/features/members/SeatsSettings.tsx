/** Settings page for seats set by hand, and what they may do. Runs do without them. */
import { useEffect } from 'react'
import { useIsRoomLocked, useSnapshot, useStudio } from '../../app/studio'
import { Button, Hint, Row } from '../../components/ui'
import { AutoApproveCard } from '../automation/AutoApproveCard'
import { AutoResumeCard } from '../quota/AutoResumeCard'
import { AddMemberForm } from './AddMemberForm'
import { MemberCard } from './MemberCard'
import { TeamPresets } from './TeamPresets'
import { PermissionSwitch } from '../rooms/PermissionSwitch'
import { formTeam } from './member-info'
import { t } from '../../i18n'

export function SeatsSettings() {
  const studio = useStudio()
  const { controller, run } = studio
  const snapshot = useSnapshot()
  const { peers, online, project } = snapshot
  const busy = useIsRoomLocked()
  const locked = busy || !online
  useEffect(() => {
    void run(() => controller.loadProviders())
  }, [controller, run])
  return (
    <div className="flex flex-col gap-4">
      <Hint>{t('已连接的模型会自动参与，通常不用设置。只有想固定角色、型号或思考等级时，才在这里为当前项目指定席位。')}</Hint>
      <AutoApproveCard />
      <AutoResumeCard />
      {project && <PermissionSwitch snapshot={snapshot} />}
      {busy && <Hint>{t('研究或计划进行中，成员配置暂不可改。')}</Hint>}
      <Row className="justify-between">
        <h2 className="text-[15px]">{t('成员 · {count}', { count: peers.length })}</h2>
        <Button icon="team" disabled={locked} title={t('检测本机已登录的模型并分配角色')} onPress={() => formTeam(studio)}>
          {t('自动组队')}
        </Button>
      </Row>
      {!peers.length && (
        <Hint>{t('还没有指定席位。指定两个以上后，本项目只用这些席位。')}</Hint>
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
    </div>
  )
}
