/** Small pieces shared by the graph, the result and the evidence. */
import { type ReactNode, createContext, useContext } from 'react'
import { Icon } from '../../components/icons'
import { Badge } from '../../components/ui'
import type { RunSnapshot, Verdict } from '../../protocol/types'
import { phaseTone } from './convergence-labels'
import { type Selection, companyKey, companyOf, isSameSelection } from './run-view'

interface OpenRun {
  run: RunSnapshot
  /** Null while the result has the page for itself. */
  selection: Selection | null
  /** Selecting the open stage again closes it. */
  select(selection: Selection): void
  close(): void
}

const RunContext = createContext<OpenRun | null>(null)
export const RunProvider = RunContext.Provider

/** The run on screen and its selected step, for the many places that link to one. */
export function useRun(): OpenRun {
  const open = useContext(RunContext)
  if (!open) throw new Error('RunProvider is missing')
  return open
}

export function PhaseBadge({ labels, phase }: { labels: Readonly<Record<string, string>>; phase: string }) {
  return <Badge tone={phaseTone(phase)}>{labels[phase] ?? phase}</Badge>
}

export const CompanyMark = ({ company }: { company: string | undefined }) => (
  <i className="cv-mark" data-company={companyKey(company)} />
)

export function Peer({ name, company }: { name: string; company?: string }) {
  const { run } = useRun()
  const owner = company || companyOf(run, name)
  return (
    <span className="cv-peer" title={owner ? `${name} (${owner})` : name}>
      <CompanyMark company={owner} />
      <span className="truncate">{name}</span>
    </span>
  )
}

export const VerdictTag = ({ verdict }: { verdict: Verdict }) => (
  <Badge tone={verdict === 'OK' ? 'good' : 'danger'}>
    <Icon name={verdict === 'OK' ? 'check' : 'close'} size={12} />
    <span className="font-mono">{verdict}</span>
  </Badge>
)

/** Opens a work item from anywhere. A name the run does not contain stays plain text. */
export function ItemLink({ name }: { name: string }) {
  const { run, selection, select } = useRun()
  const item = run.workItems.find((candidate) => candidate.meta.name === name)
  if (!item) return <code>{name}</code>
  return (
    <button
      type="button"
      className="cv-item-link"
      title={item.spec.title}
      aria-pressed={isSameSelection({ kind: 'WorkItem', name }, selection)}
      onClick={() => select({ kind: 'WorkItem', name })}
    >
      {name}
    </button>
  )
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[1em]">{title}</h3>
        {aside && <span className="text-xs text-muted">{aside}</span>}
      </div>
      {children}
    </section>
  )
}

export const Elapsed = ({ children }: { children: string }) => (
  <span className="ml-auto shrink-0 font-mono text-[11.5px] text-muted tabular-nums">{children}</span>
)

/** One Markdown list from separate statements, each kept on its own line. */
export const listSource = (items: string[], ordered = false): string =>
  items.map((item, index) => `${ordered ? `${index + 1}.` : '-'} ${item.replace(/\s*\n\s*/g, ' ')}`).join('\n')
