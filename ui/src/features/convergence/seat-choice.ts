/** Which models a new run uses. Pure functions only. */
import type { MemberRecord, ProviderStatus } from '../../protocol/types'
import { isConnected } from '../settings/provider-view'

export interface SeatChoice {
  /** Seats set by hand for this room. They take the place of the choice. */
  pinned: string[]
  usable: ProviderStatus[]
  /** Whether `usable` is known yet. */
  checked: boolean
  selected: string[]
  toggle(id: string): void
  /** Undefined leaves the choice to the engine. */
  nodes: string[] | undefined
}

/** Known to have nobody to work with. */
export const hasNobody = ({ checked, pinned, usable }: SeatChoice): boolean =>
  checked && !pinned.length && !usable.length

/** The engine converges with these and with custom providers. Others only serve as room seats. */
const BUILT_IN = new Set(['claude', 'codex', 'agy'])

export const usableProviders = (providers: ProviderStatus[]): ProviderStatus[] =>
  providers.filter((provider) => isConnected(provider) && (provider.isCustom || BUILT_IN.has(provider.id)))

/** From two active seats on, the engine uses the seats of the room instead of its defaults. */
export function pinnedSeats(members: MemberRecord[], providers: ProviderStatus[]): string[] {
  const disabled = new Set(providers.filter(({ state }) => state === 'disabled').map(({ id }) => id))
  const active = members.filter(({ paused, excluded, runtime }) => !paused && !excluded && !disabled.has(runtime))
  return active.length > 1 ? active.map(({ who }) => who) : []
}

/** A model that works alone takes two opposing roles, so that there still is a second opinion. */
export const nodesFor = (ids: string[]): string[] =>
  ids.length === 1 ? [`${ids[0]}:architect`, `${ids[0]}:skeptic`] : ids
