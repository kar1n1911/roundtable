/** 「工作台」: the result to read, the way it came about, and one input for everything. */
import { useEffect, useState } from 'react'
import { useSnapshot, useStudio, useStudioState } from '../app/studio'
import { PageFrame } from '../components/PageFrame'
import { ResourceStatus } from '../components/ui'
import { RunProvider } from '../features/convergence/bits'
import { Evidence } from '../features/convergence/Evidence'
import { FlowGraph } from '../features/convergence/FlowGraph'
import { focusComposer } from '../features/convergence/ComposerBox'
import { OmniComposer, ProjectComposer } from '../features/convergence/OmniComposer'
import { ResultColumn } from '../features/convergence/ResultColumn'
import { RunSelect, RunStatus } from '../features/convergence/RunControls'
import { type Selection, defaultSelection, hasSelection, isSameSelection } from '../features/convergence/run-view'
import { PlanBanner } from '../features/plan/PlanBanner'
import { MaterializeBar } from '../features/projects/MaterializeBar'
import { IdeaIntro, ProjectIntro } from '../features/projects/ProjectIntro'
import type { RunSnapshot } from '../protocol/types'
import { t } from '../i18n'

interface StageChoice {
  runId: string
  /** Null after the user closed the stage. */
  selection: Selection | null
}

/** Scrolls just far enough to read an element, so that the graph above it stays in sight. */
function reveal(id: string): void {
  const element = document.getElementById(id)
  const page = element?.closest('.page-scroller')
  if (!element || !page) return
  const { top, bottom } = element.getBoundingClientRect()
  const view = page.getBoundingClientRect()
  const hidden = top - (view.bottom - view.height * 0.45)
  if (hidden > 0) page.scrollBy({ top: hidden })
  else if (bottom < view.top + 60) element.scrollIntoView({ block: 'start' })
}

/** The result is not a stage beside the text, it is the text. */
const isStage = (selection: Selection | null) => selection !== null && selection.kind !== 'Delivery'
const placeOf = (selection: Selection | null) => (isStage(selection) ? 'convergence-evidence' : 'convergence-result')

/** Escape belongs to an open dialog, or to an input method, before it closes the stage. */
function useEscape(isActive: boolean, close: () => void): void {
  useEffect(() => {
    if (!isActive) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return
      close()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  })
}

/** Without a choice, a run in progress shows its current stage and a finished one its result. */
function useStageChoice(run: RunSnapshot) {
  const [choice, setChoice] = useState<StageChoice | null>(null)
  // A choice belongs to one run. The next one starts without it.
  const isCurrent = choice?.runId === run.runId && (!choice.selection || hasSelection(run, choice.selection))
  const chosen = isCurrent ? choice.selection : null
  const selection = isCurrent ? chosen : run.running ? defaultSelection(run) : null
  const close = () => setChoice({ runId: run.runId, selection: null })
  useEscape(selection !== null, close)
  useEffect(() => {
    if (choice?.selection) reveal(placeOf(choice.selection))
  }, [choice])
  return {
    selection,
    target: chosen,
    close,
    select: (next: Selection) =>
      isSameSelection(next, selection) ? close() : setChoice({ runId: run.runId, selection: next }),
  }
}

/** Before the first run, and for every new idea. */
function StartPage() {
  const { project } = useSnapshot()
  const isNewIdea = useStudioState((state) => state.convergence.isNewIdea)
  useEffect(() => {
    if (isNewIdea) focusComposer()
  }, [isNewIdea])
  return (
    <PageFrame wide footer={<ProjectComposer isFirst />}>
      <PlanBanner />
      {project ? <ProjectIntro /> : <IdeaIntro />}
      {isNewIdea && <RunSelect placeholder={t('以往想法')} />}
    </PageFrame>
  )
}

function Workbench({ run }: { run: RunSnapshot }) {
  const { project } = useSnapshot()
  const { selection, target, select, close } = useStageChoice(run)
  const isBlueprint = !project && run.charter.status.phase === 'Completed' && run.delivery.status.unifiedMarkdown !== ''
  useEffect(() => {
    // Another run is read from its start, wherever the previous one was left.
    document.querySelector('.page-scroller')?.scrollTo({ top: 0 })
  }, [run.runId])
  const composer = <OmniComposer run={run} target={target} onAsk={() => reveal(placeOf(target))} onClear={close} />
  return (
    <PageFrame wide="full" footer={composer}>
      <RunProvider value={{ run, selection, select, close }}>
        <PlanBanner />
        <RunStatus run={run} />
        {isBlueprint && <MaterializeBar run={run} />}
        <FlowGraph />
        <div className="cv-reading" data-open={isStage(selection)}>
          <ResultColumn />
          {selection && isStage(selection) && <Evidence selection={selection} />}
        </div>
      </RunProvider>
    </PageFrame>
  )
}

export function ConvergencePage() {
  const { convergence } = useStudio()
  const { run, failure, isNewIdea } = useStudioState((state) => state.convergence)
  if (run && (isNewIdea || !run.runId)) return <StartPage />
  if (run) return <Workbench run={run} />
  return (
    <PageFrame>
      <PlanBanner />
      <ResourceStatus
        failure={failure}
        loadingText={t('正在读取收敛记录…')}
        retry={() => void convergence.refresh()}
      />
    </PageFrame>
  )
}
