/** Pure helpers that turn a run into what the page shows. */
import type { RunSnapshot, WorkItem } from '../../protocol/types'
import { hasActiveRun } from '../../state/room-views'
import type { ConvergenceState } from '../../state/store'

/** Also true while an older, finished run is on screen. */
export const isRunActive = ({ run, runs }: ConvergenceState): boolean =>
  run?.running === true || hasActiveRun(runs)

export type SelectionKind = 'Charter' | 'Proposal' | 'Rfc' | 'WorkItem' | 'Delivery'
export interface Selection {
  kind: SelectionKind
  name: string
}

export const isSameSelection = (one: Selection | null, other: Selection | null): boolean =>
  one?.kind === other?.kind && one?.name === other?.name

/** The colour of a company. Unknown companies share one, so a colour never names the wrong one. */
export function companyKey(company: string | undefined): string {
  const name = (company ?? '').toLowerCase()
  if (name.includes('anthropic') || name.includes('claude')) return 'anthropic'
  if (name.includes('openai') || name.includes('codex')) return 'openai'
  if (name.includes('google') || name.includes('gemini')) return 'google'
  return name ? 'other' : 'none'
}

export function companyOf(run: RunSnapshot, peer: string | null | undefined): string | undefined {
  if (!peer) return undefined
  return (
    run.nodes.find((node) => node.meta.name === peer)?.spec.company ??
    run.proposals.find((proposal) => proposal.spec.peer === peer)?.spec.company
  )
}

/** Shorter than the labels elsewhere, because it stands inside graph nodes. */
export function formatElapsed(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 1) return ms > 0 ? '<1s' : ''
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
  return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
}

/** The control plane integrates a second draft even when its reviewer still disagrees. */
export const isContested = ({ status }: WorkItem) =>
  status.phase === 'Integrated' && status.attempts.at(-1)?.review?.verdict === 'DISPUTE'

/** Items that are not integrated or whose last review still objects, by the rule of the engine. */
export function unpassedItems(run: RunSnapshot): string[] {
  const hasPassed = ({ status }: WorkItem) =>
    status.phase === 'Integrated' && (status.attempts.at(-1)?.review?.verdict ?? 'OK') === 'OK'
  return run.workItems.filter((item) => !hasPassed(item)).map(({ meta }) => meta.name)
}

export function needsRecovery(run: RunSnapshot): boolean {
  const { phase } = run.charter.status
  return !run.running && !run.waiting && (phase === 'Failed' || (phase === 'Completed' && unpassedItems(run).length > 0))
}

/** The reason a run stopped, as the control plane recorded it. */
export const failureOf = (run: RunSnapshot) =>
  run.charter.status.phase === 'Failed' ? (run.events.findLast((event) => event.reason === 'Failed')?.message ?? '') : ''

/** Reviewers answer in JSON. Its lists are shown separately, so only the summary is left to read. */
export function critiqueSummary(raw: string): string {
  try {
    const { summary } = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { summary?: unknown }
    return typeof summary === 'string' ? summary : ''
  } catch {
    return ''
  }
}

/** How much independent work went into the one result. */
export function countEvidence(run: RunSnapshot) {
  const attempts = run.workItems.flatMap((item) => item.status.attempts)
  // The last healthy peer has to review its own work, which is no independent evidence.
  const reviews = attempts.flatMap(({ review, worker }) => (review && review.reviewer !== worker ? [review] : []))
  const contested = run.workItems.filter(isContested)
  return {
    proposals: run.proposals.filter((proposal) => proposal.status.phase === 'Submitted').length,
    critiques: run.rfc.status.critiques.length,
    resolved: run.rfc.status.disputesResolved.length,
    integrated: run.workItems.filter((item) => item.status.phase === 'Integrated').length,
    items: run.workItems.length,
    /** Accepted by somebody else than their author. */
    verified: run.workItems.filter((item) => {
      const last = item.status.attempts.at(-1)
      return item.status.phase === 'Integrated' && last?.review?.verdict === 'OK' && last.review.reviewer !== last.worker
    }).length,
    reviews: reviews.length,
    crossCompany: attempts.filter(({ review, workerCompany }) => review && review.reviewerCompany !== workerCompany).length,
    sentBack: reviews.filter((review) => review.verdict === 'DISPUTE' && !contested.some((item) => item.status.attempts.at(-1)?.review === review)).length,
    contested: contested.length,
  }
}

/** What to read first: the step in progress, or for a finished run the point where views met. */
export function defaultSelection(run: RunSnapshot): Selection {
  const rfc: Selection = { kind: 'Rfc', name: run.rfc.meta.name }
  const { phase } = run.charter.status
  if (phase === 'Proposing') {
    const proposal = run.proposals.find((item) => item.status.phase === 'Running') ?? run.proposals[0]
    if (proposal) return { kind: 'Proposal', name: proposal.meta.name }
  }
  if (phase === 'ExecutingWork') {
    const item = run.workItems.find(({ status }) => status.phase !== 'Integrated' && status.phase !== 'Open')
    if (item) return { kind: 'WorkItem', name: item.meta.name }
  }
  if (phase === 'ConvergingRfc') return rfc
  if (phase === 'Unifying') return { kind: 'Delivery', name: run.delivery.meta.name }
  return run.rfc.status.critiques.length || run.rfc.status.sharedContract ? rfc : { kind: 'Charter', name: run.charter.meta.name }
}

/** An object that a later snapshot no longer contains is not a valid selection. */
export function hasSelection(run: RunSnapshot, { kind, name }: Selection): boolean {
  if (kind === 'Proposal') return run.proposals.some((proposal) => proposal.meta.name === name)
  if (kind === 'WorkItem') return run.workItems.some((item) => item.meta.name === name)
  return true
}

export interface Position {
  peer: string | null
  text: string
}

/**
 * Splits "claude: A; codex: B" into one entry for each peer. Text in another form stays whole:
 * assigning a view to the wrong model would be worse than not splitting it.
 */
export function splitPositions(text: string, peers: string[]): Position[] {
  const names = peers.filter(Boolean).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!names.length) return [{ peer: null, text }]
  const marker = new RegExp(`(?:^|[\\n;；。|/]|\\bvs\\.?)\\s*(?:[-*]\\s+)?\\**(${names.join('|')})\\**\\s*(?:\\([^)]*\\)|（[^）]*）)?\\s*\\**[:：]\\**\\s*`, 'gi')
  const found = [...text.matchAll(marker)]
  if (!found.length || text.slice(0, found[0].index).trim()) return [{ peer: null, text }]
  return found.map((match, index) => ({
    peer: peers.find((name) => name.toLowerCase() === match[1].toLowerCase()) ?? match[1],
    text: text.slice(match.index + match[0].length, found[index + 1]?.index).replace(/[;；|/\s]+$/, ''),
  }))
}

/** Headings in the result and in the lineage can differ in numbering, emphasis and case. */
export const headingKey = (text: string) =>
  text.replace(/^[#\s]*(?:\d+(?:\.\d+)*[.、)]?\s+)?/, '').replace(/[*`_\s:：]/g, '').toLowerCase()
