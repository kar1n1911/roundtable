/** Every room of the engine, with its project and what is going on there. */
import { useStudio, useStudioState } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Badge } from '../../components/ui'
import type { RoomListEntry } from '../../protocol/types'
import type { RoomStatus } from '../../state/room-views'
import { ROOM_STATUS_LABELS, roomTitle } from '../labels'

const WAITING_FOR_USER = new Set<RoomStatus>(['draft', 'blocked', 'mergeable'])

function RoomRow({ entry, onNavigate }: { entry: RoomListEntry; onNavigate(): void }) {
  const { controller, run } = useStudio()
  const isOpen = useStudioState((state) => state.room === entry.room)
  const status = useStudioState((state) => {
    if (state.drafting.has(entry.room)) return 'planning'
    return state.roomStatuses.get(entry.room) ?? null
  })
  const open = async () => {
    await controller.selectRoom(entry.room)
    onNavigate()
  }
  return (
    <button
      type="button"
      data-room={entry.room}
      className="nav-row"
      aria-current={isOpen ? 'true' : undefined}
      title={entry.project?.path ?? entry.room}
      onClick={() => void run(open)}
    >
      <Icon name={entry.project ? 'folder' : 'lounge'} />
      <span className="min-w-0 flex-1 truncate">{roomTitle(entry)}</span>
      {status && <Badge tone={WAITING_FOR_USER.has(status) ? 'warn' : 'good'}>{ROOM_STATUS_LABELS[status]}</Badge>}
    </button>
  )
}

export function RoomList({ onNavigate }: { onNavigate(): void }) {
  const rooms = useStudioState((state) => state.rooms)
  const room = useStudioState((state) => state.room)
  const project = useStudioState((state) => state.snapshot?.project ?? null)
  // A room entered by name is unknown to the engine until something is stored in it.
  const isListed = !room || rooms.some((entry) => entry.room === room)
  const entries = isListed ? rooms : [{ room, project }, ...rooms]
  return (
    <div className="flex max-h-[34vh] flex-col gap-0.5 overflow-y-auto">
      {entries.map((entry) => (
        <RoomRow key={entry.room} entry={entry} onNavigate={onNavigate} />
      ))}
    </div>
  )
}
