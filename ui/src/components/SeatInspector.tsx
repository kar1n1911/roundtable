/** Right panel: who sits in the open room, and in which condition. */
import { useStudio, useStudioState } from '../app/studio'
import { ROLE_LABELS, effortKey, effortLabel } from '../features/labels'
import { companyLabel, memberStatus } from '../features/members/member-info'
import type { MemberRecord } from '../protocol/types'
import { Badge, Button, Hint, Row } from './ui'

const NO_MEMBERS: MemberRecord[] = []

function Seat({ member }: { member: MemberRecord }) {
  const providers = useStudioState((state) => state.providers)
  const provider = providers.find((candidate) => candidate.id === member.runtime)
  const company = companyLabel(member, providers)
  const status = memberStatus(member)
  return (
    <li className={`flex flex-col gap-1.5 border-t border-line py-3 ${member.paused ? 'opacity-60' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <strong className="truncate font-medium" title={member.who}>
          {member.who}
        </strong>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <Row className="gap-1">
        {company && <Badge tone="info">{company}</Badge>}
        <Badge>{ROLE_LABELS[member.role] ?? member.role}</Badge>
        <Badge>思考 {effortLabel(effortKey(member.effort))}</Badge>
      </Row>
      <div className="flex justify-between gap-2 font-mono text-[11.5px] text-muted tabular-nums">
        <span className="truncate">{member.model || provider?.label || member.runtime}</span>
        <span className="shrink-0" title="圆桌调度次数，不是账号额度">
          剩 {member.credit} 次
        </span>
      </div>
      {member.reason && <p className="text-xs break-words text-warn">{member.reason}</p>}
    </li>
  )
}

export function SeatInspector({ onNavigate }: { onNavigate(): void }) {
  const { navigate } = useStudio()
  const members = useStudioState((state) => state.snapshot?.peers ?? NO_MEMBERS)
  const enabledCount = members.filter((member) => !member.paused).length
  const manage = () => {
    navigate('members')
    onNavigate()
  }
  return (
    <aside
      aria-label="席位"
      className="flex h-full w-[272px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-line bg-rail p-4"
    >
      <div className="flex items-baseline justify-between">
        <h2 className="text-[15px]">席位</h2>
        <span className="font-mono text-xs text-muted tabular-nums">
          {enabledCount} / {members.length} 启用
        </span>
      </div>
      {members.length ? (
        <ul>
          {members.map((member) => (
            <Seat key={member.who} member={member} />
          ))}
        </ul>
      ) : (
        <Hint>还没有成员。自动组队会检测本机已登录的模型。</Hint>
      )}
      <Button icon="members" onPress={manage}>
        管理成员
      </Button>
    </aside>
  )
}
