/** Read-only viewer for a delivered plan's Git patch. */
import { useMemo, useState } from 'react'
import { useMediaQuery, useRoomForm, useStudio } from '../app/studio'
import type { ExternalEditorId } from '../bridge/types'
import type { PlanDiffFile, PlanDiffView } from '../protocol/types'
import { type DiffFile, parseUnifiedDiff } from './diff-parser'
import { SplitDiff, UnifiedDiff } from './DiffTables'
import { type RevealTarget, useReveal } from './Progressive'
import { Segmented } from './fields'
import { Icon } from './icons'
import { firstOpenFile } from './progressive-rules'
import { Button, Card, Hint, Row } from './ui'
import { t } from '../i18n'

type DiffLayout = 'split' | 'unified'
const layouts = (): { value: DiffLayout; label: string }[] => [
  { value: 'split', label: t('并排') },
  { value: 'unified', label: t('合并') },
]
const EDITORS: { id: ExternalEditorId; label: string }[] = [
  { id: 'cursor', label: 'Cursor' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'orca', label: 'Orca' },
]

function LineCounts({ file }: { file: Pick<PlanDiffFile, 'added' | 'removed'> }) {
  return (
    <span className="shrink-0 font-mono text-xs tabular-nums">
      <span className="text-good">+{file.added}</span>{' '}
      <span className="text-danger">−{file.removed}</span>
    </span>
  )
}

/** Only the desktop app can start another program. */
function EditorButtons({ projectPath, filePath }: { projectPath: string | null; filePath: string }) {
  const { bridge } = useStudio()
  if (!bridge.capabilities.canOpenExternalEditor || !projectPath) return null
  return (
    <Row className="diff-editors px-3 py-1.5 text-xs text-muted">
      <Icon name="external" size={13} />
      {EDITORS.map(({ id, label }) => (
        <Button
          key={id}
          variant="ghost"
          onPress={() => bridge.openInEditor({ editor: id, projectPath, filePath })}
        >
          {label}
        </Button>
      ))}
    </Row>
  )
}

function fileElementId(path: string): string {
  return `diff:${path}`
}

interface FileDiffProps {
  file: DiffFile
  layout: DiffLayout
  projectPath: string | null
  open: boolean
  onOpenChange(open: boolean): void
}

function FileDiff({ file, layout, projectPath, open, onOpenChange }: FileDiffProps) {
  return (
    <details
      id={fileElementId(file.path)}
      className="diff-file border-t border-line"
      open={open}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
    >
      <summary className="px-3 py-2 font-mono text-[12.5px]">
        <span className="break-all">{file.path}</span> <LineCounts file={file} />
      </summary>
      {open && (
        <>
          <EditorButtons projectPath={projectPath} filePath={file.path} />
          {layout === 'split' ? <SplitDiff lines={file.lines} /> : <UnifiedDiff lines={file.lines} />}
        </>
      )}
    </details>
  )
}

export function DiffViewer({ diff, projectPath }: { diff: PlanDiffView; projectPath: string | null }) {
  const files = useMemo(() => parseUnifiedDiff(diff.patch), [diff.patch])
  const openByDefault = useMemo(() => firstOpenFile(files), [files])
  /** What the user opened or closed. It belongs to the viewer, so a change of the layout keeps it. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [target, setTarget] = useState<RevealTarget | null>(null)
  const setOpen = (path: string, open: boolean) => setChosen((last) => new Map(last).set(path, open))
  const show = (path: string) => {
    setOpen(path, true)
    setTarget((last) => ({ id: path, seq: (last?.seq ?? 0) + 1 }))
  }
  useReveal(target, () => target && document.getElementById(fileElementId(target.id)), 'start')
  const fitsTwoColumns = useMediaQuery('(min-width: 820px)')
  const defaultLayout = fitsTwoColumns ? 'split' : 'unified'
  const [layout, setLayout] = useRoomForm<DiffLayout>('diff-layout', defaultLayout)
  const summary: PlanDiffFile[] = diff.files.length ? diff.files : files
  if (!summary.length) return <Hint>{t('没有可显示的改动。')}</Hint>
  const totals = {
    added: summary.reduce((sum, file) => sum + file.added, 0),
    removed: summary.reduce((sum, file) => sum + file.removed, 0),
  }
  return (
    <Card className="overflow-hidden p-0!">
      <Row className="px-3 py-2.5">
        <strong className="font-medium">{t('改动 {count} 个文件', { count: summary.length })}</strong>
        <LineCounts file={totals} />
        <code className="chip">{diff.branch}</code>
        <span className="flex-1" />
        <Segmented label={t('改动的显示方式')} value={layout} options={layouts()} onChange={setLayout} />
      </Row>
      {summary.length > 1 && (
        <Row className="gap-1 px-3 pb-2.5">
          {summary.map((file) => (
            <button
              key={file.path}
              type="button"
              className="chip hover:text-accent"
              onClick={() => show(file.path)}
            >
              {file.path}
            </button>
          ))}
        </Row>
      )}
      {files.map((file) => (
        <FileDiff
          key={file.path}
          file={file}
          layout={layout}
          projectPath={projectPath}
          open={chosen.get(file.path) ?? file.path === openByDefault}
          onOpenChange={(open) => setOpen(file.path, open)}
        />
      ))}
    </Card>
  )
}
