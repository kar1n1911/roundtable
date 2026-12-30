/** Every room of the engine, with its project and what is going on there. */
import { useStudio, useStudioState } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Badge } from '../../components/ui'
import type { RoomListEntry } from '../../protocol/types'
import type { RoomStatus } from '../../state/room-views'
import { IDEA_ROOM, ROOM_STATUS_LABELS, roomTitle } from '../labels'
import { orderedRooms } from './room-order'

const WAITING_FOR_USER = new Set<RoomStatus>(['draft', 'blocked', 'mergeable'])

function RoomRow({ entry, onNavigate }: { entry: RoomListEntry; onNavigate(): void }) {
  const { openRoom, run } = useStudio()
  const isOpen = useStudioState((state) => state.room === entry.room)
  const status = useStudioState((state) => {
    if (state.drafting.has(entry.room)) return 'planning'
    return state.roomStatuses.get(entry.room) ?? null
  })
  const open = async () => {
    await openRoom(entry.room)
    onNavigate()
  }
  const isIdea = entry.room === IDEA_ROOM && !entry.project
  return (
    <button
      type="button"
      data-room={entry.room}
      className={`nav-row ${isIdea ? 'idea-row' : ''}`}
      aria-current={isOpen ? 'true' : undefined}
      title={entry.project?.path ?? entry.room}
      onClick={() => void run(open)}
    >
      <Icon name={entry.project ? 'folder' : isIdea ? 'pencil' : 'lounge'} />
      <span className="min-w-0 flex-1 truncate">{roomTitle(entry)}</span>
      {status && <Badge tone={WAITING_FOR_USER.has(status) ? 'warn' : 'good'}>{ROOM_STATUS_LABELS[status]}</Badge>}
    </button>
  )
}

export function RoomList({ onNavigate }: { onNavigate(): void }) {
  const state = useStudioState((current) => current)
  return (
    <div className="flex flex-col gap-0.5">
      {orderedRooms(state).map((entry) => (
        <RoomRow key={entry.room} entry={entry} onNavigate={onNavigate} />
      ))}
    </div>
  )
}
