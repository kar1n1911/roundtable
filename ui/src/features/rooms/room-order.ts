import type { RoomListEntry } from '../../protocol/types'
import { IDEA_ROOM } from '../../state/room-views'
import type { StudioState } from '../../state/store'

/** The projects, in the order of the rail and of Cmd/Ctrl + 1 to 9. The room for ideas is none of them. */
export function projectRooms({ rooms, room, snapshot }: Pick<StudioState, 'rooms' | 'room' | 'snapshot'>): RoomListEntry[] {
  // A room entered by name is unknown to the engine until something is stored in it.
  const isListed = !room || rooms.some((entry) => entry.room === room)
  const known = isListed ? rooms : [{ room, project: snapshot?.project ?? null }, ...rooms]
  return known.filter((entry) => entry.room !== IDEA_ROOM && entry.project != null)
}
