/** Left rail: projects, permission of the open one, and the six views. */
import { useSnapshot, useStudio, useStudioState } from '../app/studio'
import { OpenRoomPanel } from '../features/rooms/OpenRoomPanel'
import { PermissionSwitch } from '../features/rooms/PermissionSwitch'
import { RoomList } from '../features/rooms/RoomList'
import { TAB_LABELS, TAB_ORDER } from '../features/labels'
import type { RoomSnapshot } from '../protocol/types'
import { roomStatus } from '../state/room-views'
import type { StudioTab } from '../state/store'
import { Icon, type IconName } from './icons'
import { Badge } from './ui'

const TAB_ICONS: Record<StudioTab, IconName> = {
  research: 'research',
  plan: 'plan',
  discussion: 'discussion',
  tasks: 'tasks',
  history: 'history',
  members: 'members',
}
const PLAN_STATUSES = new Set(['起草中', '执行中'])

function TabBadge({ tab, snapshot }: { tab: StudioTab; snapshot: RoomSnapshot }) {
  const isDrafting = useStudioState((state) => state.drafting.has(state.room))
  const status = roomStatus(snapshot)
  if (tab === 'research') return status === '盲审中' ? <Badge tone="good">进行中</Badge> : null
  if (tab === 'tasks') {
    const unfinished = snapshot.tasks.filter((task) => task.state !== 'done').length
    return unfinished ? <Badge>{unfinished}</Badge> : null
  }
  if (tab !== 'plan') return null
  if (isDrafting) return <Badge tone="good">起草中</Badge>
  if (!status || status === '盲审中') return null
  return <Badge tone={PLAN_STATUSES.has(status) ? 'good' : 'warn'}>{status}</Badge>
}

function Navigation({ onNavigate }: { onNavigate(): void }) {
  const { navigate } = useStudio()
  const activeTab = useStudioState((state) => state.activeTab)
  const snapshot = useStudioState((state) => state.snapshot)
  return (
    <nav aria-label="页面" className="flex flex-col gap-0.5">
      {TAB_ORDER.map((tab) => (
        <button
          key={tab}
          type="button"
          data-tab={tab}
          className="nav-row"
          aria-current={tab === activeTab ? 'page' : undefined}
          onClick={() => {
            navigate(tab)
            onNavigate()
          }}
        >
          <Icon name={TAB_ICONS[tab]} />
          <span className="flex-1 truncate">{TAB_LABELS[tab]}</span>
          {snapshot && <TabBadge tab={tab} snapshot={snapshot} />}
        </button>
      ))}
    </nav>
  )
}

function ProjectPermission() {
  const snapshot = useSnapshot()
  return snapshot.project ? <PermissionSwitch snapshot={snapshot} /> : null
}

/** `onNavigate` lets a narrow window close the rail after a choice. */
export function WorkspaceRail({ onNavigate }: { onNavigate(): void }) {
  const hasSnapshot = useStudioState((state) => state.snapshot !== null)
  return (
    <aside
      aria-label="项目与导航"
      className="flex h-full w-[256px] shrink-0 flex-col gap-5 overflow-y-auto border-r border-line bg-rail p-3"
    >
      <Navigation onNavigate={onNavigate} />
      <section className="flex flex-col gap-1">
        <h2 className="section-label px-2 font-sans">项目</h2>
        <RoomList onNavigate={onNavigate} />
        <OpenRoomPanel onNavigate={onNavigate} />
      </section>
      {hasSnapshot && <ProjectPermission />}
    </aside>
  )
}
