/** Who can take over a waiting step. Whether somebody is independent enough is up to the engine. */
import { t } from '../../i18n'
import type { QuotaWait, RoomSnapshot, RunSnapshot } from '../../protocol/types'
import { readStudy } from '../../state/room-views'
import type { StudioState } from '../../state/store'
import { pinnedSeats, usableProviders } from '../convergence/seat-choice'
import { shortName } from '../settings/provider-view'

export interface Replacement {
  value: string
  label: string
}

/** Those who take part already would be refused, so they are not offered. */
function participants(snapshot: RoomSnapshot, wait: QuotaWait, run: RunSnapshot | null): string[] {
  if (wait.kind === 'converge') return run?.nodes.map(({ meta }) => meta.name) ?? []
  if (wait.kind !== 'study' || wait.stage === 'summary') return []
  return readStudy(snapshot)?.seats.map(({ who }) => who) ?? []
}

export function replacementsFor(
  snapshot: RoomSnapshot,
  wait: QuotaWait,
  { providerStatuses, convergence }: Pick<StudioState, 'providerStatuses' | 'convergence'>,
): Replacement[] {
  const taken = new Set([wait.who, ...participants(snapshot, wait, convergence.run)])
  const isFree = ({ value }: Replacement) => !taken.has(value)
  // Without seats of its own, a room converges with the connected providers.
  if (wait.kind === 'converge' && !pinnedSeats(snapshot.peers, providerStatuses).length) {
    return usableProviders(providerStatuses)
      .map((provider) => ({ value: provider.id, label: shortName(provider) }))
      .filter(isFree)
  }
  return snapshot.peers
    .filter(({ paused }) => !paused)
    .map(({ who, health }) => ({ value: who, label: health === 'cooldown' ? t('{who}（冷却中）', { who }) : who }))
    .filter(isFree)
}
