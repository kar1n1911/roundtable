/** One seat with its controls. */
import { useStudio, useStudioState } from '../../app/studio'
import { SelectField } from '../../components/fields'
import { Badge, Button, Card, Row } from '../../components/ui'
import type { MemberCommand, MemberRecord } from '../../protocol/types'
import { ROLE_LABELS, effortFromKey, effortKey, effortOptions, joinParts } from '../labels'
import { companyLabel, memberStatus } from './member-info'

function MemberControls({ member }: { member: MemberRecord }) {
  const { controller, confirm } = useStudio()
  const { room, who, paused } = member
  const send = (payload: MemberCommand) => controller.execute({ domain: 'member', payload })
  const askToClearNotes = () =>
    confirm({
      message: `清空 ${who} 的笔记？此操作不能撤销。`,
      confirmLabel: '清空笔记',
      tone: 'danger',
      onConfirm: () => send({ action: 'clear_notes', room, who }),
    })
  const askToRemove = () =>
    confirm({
      message: `解绑 ${who}？其历史任务会保留，笔记会清空。`,
      confirmLabel: '解绑',
      tone: 'danger',
      onConfirm: () => send({ action: 'remove', room, who }),
    })
  return (
    <Row className="items-end">
      {!member.session && (
        <SelectField
          id={`effort-${who}`}
          label="思考等级"
          value={effortKey(member.effort)}
          options={effortOptions()}
          onChange={(key) => send({ action: 'change_effort', room, who, effort: effortFromKey(key) })}
        />
      )}
      <Button
        variant={paused ? 'primary' : 'outline'}
        onPress={() => send({ action: 'set_paused', room, who, paused: !paused })}
      >
        {paused ? '启用' : '暂停'}
      </Button>
      <Button onPress={askToClearNotes}>清空笔记</Button>
      <Button variant="danger" onPress={askToRemove}>
        解绑
      </Button>
    </Row>
  )
}

export function MemberCard({ member, locked }: { member: MemberRecord; locked: boolean }) {
  const company = useStudioState((state) => companyLabel(member, state.providers))
  const runtime = member.port ? `${member.runtime} :${member.port}` : member.runtime
  const model = member.session ? '沿用已有会话' : member.model || '默认模型'
  const status = memberStatus(member)
  return (
    <Card className="flex h-full flex-col gap-2.5">
      <Row>
        <strong className="min-w-0 truncate font-medium">{member.who}</strong>
        <Badge>{ROLE_LABELS[member.role] ?? member.role}</Badge>
        {company && <Badge tone="info">{company}</Badge>}
        <span className="flex-1" />
        <Badge tone={status.tone}>{status.label}</Badge>
      </Row>
      <p className="font-mono text-xs text-muted">
        {joinParts(runtime, model, `本轮剩余 ${member.credit} 次`)}
      </p>
      {member.reason && <p className="text-[13px] break-words text-warn">{member.reason}</p>}
      {!locked && <MemberControls member={member} />}
    </Card>
  )
}
