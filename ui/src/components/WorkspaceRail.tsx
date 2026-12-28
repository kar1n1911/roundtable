/** Left rail: projects, permission of the open one, and the views. */
import { useSnapshot, useStudio, useStudioState } from '../app/studio'
import { isRunActive } from '../features/convergence/run-view'
import { OpenRoomPanel } from '../features/rooms/OpenRoomPanel'
import { PermissionSwitch } from '../features/rooms/PermissionSwitch'
import { RoomList } from '../features/rooms/RoomList'
import { ROOM_STATUS_LABELS, TAB_LABELS, TAB_ORDER } from '../features/labels'
import type { RoomSnapshot } from '../protocol/types'
import { type RoomStatus, roomStatus } from '../state/room-views'
import type { StudioTab } from '../state/store'
import { Icon, type IconName } from './icons'
import { Badge } from './ui'
import { t } from '../i18n'

const TAB_ICONS: Record<StudioTab, IconName> = {
  convergence: 'convergence',
  research: 'research',
  plan: 'plan',
  discussion: 'discussion',
  tasks: 'tasks',
  history: 'history',
  members: 'members',
}
const PLAN_STATUSES = new Set<RoomStatus>(['planning', 'running'])

function TabBadge({ tab, snapshot }: { tab: StudioTab; snapshot: RoomSnapshot }) {
  const isDrafting = useStudioState((state) => state.drafting.has(state.room))
  const isConverging = useStudioState((state) => isRunActive(state.convergence))
  const status = roomStatus(snapshot)
  if (tab === 'convergence') return isConverging ? <Badge tone="good">{t('收敛中')}</Badge> : null
  if (tab === 'research') return status === 'studying' ? <Badge tone="good">{t('进行中')}</Badge> : null
  if (tab === 'tasks') {
    const unfinished = snapshot.tasks.filter((task) => task.state !== 'done').length
    return unfinished ? <Badge>{unfinished}</Badge> : null
  }
  if (tab !== 'plan') return null
  if (isDrafting) return <Badge tone="good">{t('起草中')}</Badge>
  if (!status || status === 'studying') return null
  return <Badge tone={PLAN_STATUSES.has(status) ? 'good' : 'warn'}>{ROOM_STATUS_LABELS[status]}</Badge>
}

function Navigation({ onNavigate }: { onNavigate(): void }) {
  const { navigate } = useStudio()
  const activeTab = useStudioState((state) => state.activeTab)
  const snapshot = useStudioState((state) => state.snapshot)
  return (
    <nav aria-label={t('页面')} className="flex flex-col gap-0.5">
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
      aria-label={t('项目与导航')}
      className="flex h-full w-[256px] shrink-0 flex-col gap-5 overflow-y-auto border-r border-line bg-rail p-3"
    >
      <Navigation onNavigate={onNavigate} />
      <section className="flex flex-col gap-1">
        <h2 className="section-label px-2 font-sans">{t('项目')}</h2>
        <RoomList onNavigate={onNavigate} />
        <OpenRoomPanel onNavigate={onNavigate} />
      </section>
      {hasSnapshot && <ProjectPermission />}
    </aside>
  )
}
