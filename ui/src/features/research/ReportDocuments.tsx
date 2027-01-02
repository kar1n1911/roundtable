/** Two ways to read the published documents of a stage: side by side, or one at a time. */
import { useState } from 'react'
import { LongMarkdown, VerdictBadge } from '../../components/Markdown'
import { Segmented } from '../../components/fields'
import { Card, Hint } from '../../components/ui'
import type { PublishedDocument } from '../../protocol/types'
import { t } from '../../i18n'

type Verdict = 'ok' | 'dispute' | null
export type ReportLayout = 'arena' | 'reader'

/** Reviewers open with `[OK]` or `[DISPUTE]`. A dispute anywhere in the text counts too. */
function readVerdict(body: string): Verdict {
  if (body.includes('[DISPUTE]')) return 'dispute'
  return body.trimStart().startsWith('[OK]') ? 'ok' : null
}

/** The heading shows the verdict, so the text need not repeat it. */
function withoutLeadingVerdict(body: string): string {
  return body.trimStart().replace(/^\[(?:OK|DISPUTE)\]\s*/, '')
}

function DocumentHeading({ entry, named }: { entry: PublishedDocument; named: boolean }) {
  const verdict = readVerdict(entry.body)
  return (
    <header className="flex items-center gap-2 border-b border-line pb-2">
      <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-accent-tint px-1.5 font-mono text-xs font-semibold text-accent">
        {entry.label}
      </span>
      <span className="flex-1 truncate text-muted">{named ? entry.who : t('匿名席位')}</span>
      {verdict && <VerdictBadge verdict={verdict} />}
    </header>
  )
}

interface DocumentsProps {
  documents: PublishedDocument[]
  layout: ReportLayout
  /** False hides the authors, so the text can be judged on its own. */
  named: boolean
}

function ArenaGrid({ documents, named }: Omit<DocumentsProps, 'layout'>) {
  return (
    <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))]">
      {documents.map((entry) => (
        <Card key={entry.label} className="flex flex-col gap-3">
          <DocumentHeading entry={entry} named={named} />
          <LongMarkdown source={withoutLeadingVerdict(entry.body)} />
        </Card>
      ))}
    </div>
  )
}

function EditorialReader({ documents, named }: Omit<DocumentsProps, 'layout'>) {
  const [selectedLabel, setSelectedLabel] = useState('')
  const entry = documents.find(({ label }) => label === selectedLabel) ?? documents[0]
  return (
    <Card className="flex flex-col gap-4">
      {documents.length > 1 && (
        <Segmented
          label={t('席位')}
          className="self-start"
          value={entry.label}
          options={documents.map(({ label }) => ({ value: label, label: t('席位 {label}', { label }) }))}
          onChange={setSelectedLabel}
        />
      )}
      <div className="reader flex w-full flex-col gap-4">
        <DocumentHeading entry={entry} named={named} />
        <LongMarkdown key={entry.label} source={withoutLeadingVerdict(entry.body)} />
      </div>
    </Card>
  )
}

export function ReportDocuments({ documents, layout, named }: DocumentsProps) {
  if (!documents.length) return <Hint>{t('这个阶段没有稿件。')}</Hint>
  if (documents.length === 1) return <EditorialReader documents={documents} named />
  return layout === 'arena' ? (
    <ArenaGrid documents={documents} named={named} />
  ) : (
    <EditorialReader documents={documents} named={named} />
  )
}
