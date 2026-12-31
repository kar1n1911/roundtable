/** Window layout: the title bar, the projects on the left, and the open project. */
import { type ReactNode, useEffect, useState } from 'react'
import { CommandPalette } from '../components/CommandPalette'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { NoticeBar } from '../components/NoticeBar'
import { SettingsModal } from '../components/SettingsModal'
import { TitleBar } from '../components/TitleBar'
import { WorkspaceRail } from '../components/WorkspaceRail'
import { Hint } from '../components/ui'
import { RecordsModal } from '../features/records/Records'
import { ConvergencePage } from '../pages/ConvergencePage'
import { PlanPage } from '../pages/PlanPage'
import { useShortcuts } from './shortcuts'
import { useMediaQuery, useStudio, useStudioState } from './studio'
import { t } from '../i18n'

interface SidePanel {
  open: boolean
  /** Docked, the rail takes part in the layout. Otherwise it floats above the page. */
  docked: boolean
  toggle(): void
  closeIfFloating(): void
}

/** Open by default where there is room for it. Crossing that width restores the default. */
function useSidePanel(dockedFrom: string): SidePanel {
  const docked = useMediaQuery(`(min-width: ${dockedFrom})`)
  const [choice, setChoice] = useState({ docked, open: docked })
  const open = choice.docked === docked ? choice.open : docked
  return {
    open,
    docked,
    toggle: () => setChoice({ docked, open: !open }),
    closeIfFloating: () => {
      if (!docked) setChoice({ docked, open: false })
    },
  }
}

function RailSlot({ panel, children }: { panel: SidePanel; children: ReactNode }) {
  if (!panel.open) return null
  if (panel.docked) return children
  return (
    <>
      <div className="absolute inset-0 z-10 bg-canvas opacity-70" onClick={panel.closeIfFloating} />
      <div className="absolute inset-y-0 left-0 z-20 max-w-[88vw]">{children}</div>
    </>
  )
}

function ActivePage() {
  const view = useStudioState((state) => state.view)
  const room = useStudioState((state) => state.room)
  const ideaVisits = useStudioState((state) => state.ideaVisits)
  const hasSnapshot = useStudioState((state) => state.snapshot !== null)
  if (!hasSnapshot) {
    return (
      <div className="p-6">
        <Hint>{t('正在读取圆桌…')}</Hint>
      </div>
    )
  }
  const Page = view === 'plan' ? PlanPage : ConvergencePage
  // The key gives every room, and every new idea, its own page state.
  return (
    <ErrorBoundary key={`${view}:${room}:${ideaVisits}`}>
      <Page />
    </ErrorBoundary>
  )
}

export function App() {
  const { controller, run } = useStudio()
  // Texts are read while rendering, so a new language has to render the whole window again.
  useStudioState((state) => state.locale)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const rail = useSidePanel('820px')

  useEffect(() => {
    void run(() => Promise.all([controller.start(), controller.loadProviders()]))
  }, [controller, run])

  useShortcuts(() => setPaletteOpen((isOpen) => !isOpen))

  return (
    <div className="relative flex h-full flex-col">
      <div className="ambient" />
      <TitleBar
        railOpen={rail.open}
        onToggleRail={rail.toggle}
        onOpenPalette={() => setPaletteOpen(true)}
      />
      <div className="relative flex min-h-0 flex-1">
        <RailSlot panel={rail}>
          <WorkspaceRail onNavigate={rail.closeIfFloating} />
        </RailSlot>
        <main className="relative flex min-w-0 flex-1 flex-col">
          <NoticeBar />
          <ActivePage />
        </main>
      </div>
      <RecordsModal />
      <SettingsModal />
      <ConfirmDialog />
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  )
}
