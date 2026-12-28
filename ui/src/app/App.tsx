/** Window layout: title bar, project rail, the active page and the seat inspector. */
import { type ReactNode, useEffect, useState } from 'react'
import { CommandPalette } from '../components/CommandPalette'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { SeatInspector } from '../components/SeatInspector'
import { TitleBar } from '../components/TitleBar'
import { WorkspaceRail } from '../components/WorkspaceRail'
import { Hint, IconButton, Prose } from '../components/ui'
import { ConvergencePage } from '../pages/ConvergencePage'
import { DiscussionPage } from '../pages/DiscussionPage'
import { HistoryPage } from '../pages/HistoryPage'
import { MembersPage } from '../pages/MembersPage'
import { PlanPage } from '../pages/PlanPage'
import { ResearchPage } from '../pages/ResearchPage'
import { TasksPage } from '../pages/TasksPage'
import { TAB_ORDER } from '../features/labels'
import type { StudioTab } from '../state/store'
import { useMediaQuery, useStudio, useStudioState } from './studio'
import { t } from '../i18n'

const PAGES: Record<StudioTab, () => ReactNode> = {
  convergence: ConvergencePage,
  research: ResearchPage,
  plan: PlanPage,
  discussion: DiscussionPage,
  tasks: TasksPage,
  history: HistoryPage,
  members: MembersPage,
}

interface SidePanel {
  open: boolean
  /** Docked panels take part in the layout; the others float above the page. */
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

function SidePanelSlot({ panel, side, children }: { panel: SidePanel; side: 'left' | 'right'; children: ReactNode }) {
  if (!panel.open) return null
  if (panel.docked) return children
  const edge = side === 'left' ? 'left-0' : 'right-0'
  return (
    <>
      <div className="absolute inset-0 z-10 bg-canvas opacity-70" onClick={panel.closeIfFloating} />
      <div className={`absolute inset-y-0 z-20 max-w-[88vw] ${edge}`}>{children}</div>
    </>
  )
}

function NoticeBar() {
  const { store } = useStudio()
  const notice = useStudioState((state) => state.notice)
  return (
    <div role="status">
      {notice && (
        <div
          className={`notice flex items-start gap-2 border-b border-line px-5 py-2 ${notice.tone === 'error' ? 'notice-error bg-danger-tint text-danger' : 'bg-info-tint text-info'}`}
        >
          <Prose className="flex-1 self-center">{notice.text}</Prose>
          <IconButton icon="close" label={t('关闭提示')} onPress={() => store.update({ notice: null })} />
        </div>
      )}
    </div>
  )
}

function ActivePage() {
  const activeTab = useStudioState((state) => state.activeTab)
  const room = useStudioState((state) => state.room)
  const hasSnapshot = useStudioState((state) => state.snapshot !== null)
  if (!hasSnapshot) {
    return (
      <div className="p-6">
        <Hint>{t('正在读取圆桌…')}</Hint>
      </div>
    )
  }
  const Page = PAGES[activeTab]
  // The key gives every room its own page state.
  return (
    <ErrorBoundary key={`${activeTab}:${room}`}>
      <Page />
    </ErrorBoundary>
  )
}

export function App() {
  const { bridge, controller, navigate, run } = useStudio()
  // Texts are read while rendering, so a new language has to render the whole window again.
  useStudioState((state) => state.locale)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const rail = useSidePanel('820px')
  const inspector = useSidePanel('1100px')

  useEffect(() => {
    void run(() => Promise.all([controller.start(), controller.loadProviders()]))
  }, [controller, run])

  useEffect(() => {
    const togglePalette = (event: KeyboardEvent) => {
      const isShortcut = (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
      if (!isShortcut || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      setPaletteOpen((isOpen) => !isOpen)
    }
    window.addEventListener('keydown', togglePalette)
    return () => window.removeEventListener('keydown', togglePalette)
  }, [])

  useEffect(() => {
    // Browsers and Orca keep these keys for their own tabs.
    if (!bridge.capabilities.inDesktopWindow) return
    const openPage = (event: KeyboardEvent) => {
      const isShortcut = (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
      const tab = isShortcut && /^[1-9]$/.test(event.key) && TAB_ORDER[Number(event.key) - 1]
      if (!tab) return
      event.preventDefault()
      navigate(tab)
    }
    window.addEventListener('keydown', openPage)
    return () => window.removeEventListener('keydown', openPage)
  }, [bridge, navigate])

  return (
    <div className="relative flex h-full flex-col">
      <div className="ambient" />
      <TitleBar
        railOpen={rail.open}
        inspectorOpen={inspector.open}
        onToggleRail={rail.toggle}
        onToggleInspector={inspector.toggle}
        onOpenPalette={() => setPaletteOpen(true)}
      />
      <div className="relative flex min-h-0 flex-1">
        <SidePanelSlot panel={rail} side="left">
          <WorkspaceRail onNavigate={rail.closeIfFloating} />
        </SidePanelSlot>
        <main className="relative flex min-w-0 flex-1 flex-col">
          <NoticeBar />
          <ActivePage />
        </main>
        <SidePanelSlot panel={inspector} side="right">
          <SeatInspector onNavigate={inspector.closeIfFloating} />
        </SidePanelSlot>
      </div>
      <ConfirmDialog />
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  )
}
