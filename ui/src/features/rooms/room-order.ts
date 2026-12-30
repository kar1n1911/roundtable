import type { RoomListEntry } from '../../protocol/types'
import type { StudioState } from '../../state/store'
import { IDEA_ROOM } from '../labels'

/** Ideas come first, also before the engine has stored anything for them. */
export function orderedRooms({ rooms, room, snapshot }: Pick<StudioState, 'rooms' | 'room' | 'snapshot'>): RoomListEntry[] {
  // A room entered by name is unknown to the engine until something is stored in it.
  const isListed = !room || rooms.some((entry) => entry.room === room)
  const known = isListed ? rooms : [{ room, project: snapshot?.project ?? null }, ...rooms]
  const idea = known.find((entry) => entry.room === IDEA_ROOM) ?? { room: IDEA_ROOM, project: null }
  return [idea, ...known.filter((entry) => entry.room !== IDEA_ROOM)]
}
