/** The way to a new idea, and every project with what is going on there. */
import type { ReactNode } from 'react'
import { useStudio, useStudioState } from '../../app/studio'
import { Icon, type IconName } from '../../components/icons'
import { NEW_IDEA_KEYS } from '../../components/TitleBar'
import { Badge } from '../../components/ui'
import { IDEA_ROOM, type RoomStatus } from '../../state/room-views'
import { ROOM_STATUS_LABELS, roomTitle } from '../labels'
import { projectRooms } from './room-order'
import { t } from '../../i18n'

const WAITING_FOR_USER = new Set<RoomStatus>(['draft', 'blocked', 'mergeable'])

const toneOf = (status: RoomStatus) =>
  WAITING_FOR_USER.has(status) ? 'warn' : status === 'waiting' ? 'neutral' : 'good'

interface RoomRowProps {
  room: string
  icon: IconName
  label: string
  title: string
  /** Shown while nothing is going on. */
  hint?: ReactNode
  onOpen(): Promise<void>
}

function RoomRow({ room, icon, label, title, hint, onOpen }: RoomRowProps) {
  const { run } = useStudio()
  const isOpen = useStudioState((state) => state.room === room)
  const status = useStudioState((state) => {
    if (state.drafting.has(room)) return 'planning'
    if (state.liveRooms.has(room)) return 'running'
    return state.roomStatuses.get(room) ?? null
  })
  return (
    <button
      type="button"
      data-room={room}
      className="nav-row"
      aria-current={isOpen ? 'true' : undefined}
      title={title}
      onClick={() => void run(onOpen)}
    >
      <Icon name={icon} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {status ? <Badge tone={toneOf(status)}>{ROOM_STATUS_LABELS[status]}</Badge> : hint}
    </button>
  )
}

export function NewIdeaRow({ onNavigate }: { onNavigate(): void }) {
  const { bridge, startNewIdea } = useStudio()
  const open = async () => {
    await startNewIdea()
    onNavigate()
  }
  const hint = bridge.capabilities.inDesktopWindow && <kbd className="keycap">{NEW_IDEA_KEYS}</kbd>
  return (
    <RoomRow room={IDEA_ROOM} icon="pencil" label={t('新想法')} title={t('从一个想法开始')} hint={hint} onOpen={open} />
  )
}

export function ProjectList({ onNavigate }: { onNavigate(): void }) {
  const { openRoom } = useStudio()
  const state = useStudioState((current) => current)
  const open = async (room: string) => {
    await openRoom(room)
    onNavigate()
  }
  return projectRooms(state).map((entry) => (
    <RoomRow
      key={entry.room}
      room={entry.room}
      icon={entry.project ? 'folder' : 'lounge'}
      label={roomTitle(entry)}
      title={entry.project?.path ?? entry.room}
      onOpen={() => open(entry.room)}
    />
  ))
}
