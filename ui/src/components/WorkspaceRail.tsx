/** Left rail: a new idea, the projects, and below them the settings. A project always opens in its studio. */
import { useSnapshot, useStudio, useStudioState } from '../app/studio'
import { ROOM_STATUS_LABELS } from '../features/labels'
import { OpenRoomPanel } from '../features/rooms/OpenRoomPanel'
import { NewIdeaRow, ProjectList } from '../features/rooms/RoomList'
import { isWaiting, studyWait } from '../state/quota'
import { readStudy } from '../state/room-views'
import { Icon } from './icons'
import { SHORTCUT_KEY } from './TitleBar'
import { Badge } from './ui'
import { t } from '../i18n'

/** Shown only where there is something to read. A study that runs or waits is marked. */
function RecordsButton({ onNavigate }: { onNavigate(): void }) {
  const { store } = useStudio()
  const snapshot = useSnapshot()
  const study = readStudy(snapshot)
  if (!study && !snapshot.events.length) return null
  const wait = study && studyWait(snapshot, study.round)
  const status = !wait ? 'studying' : isWaiting(wait) ? 'waiting' : 'blocked'
  const tone = { studying: 'good', waiting: 'neutral', blocked: 'warn' } as const
  const open = () => {
    store.update({ recordsOpen: true })
    onNavigate()
  }
  return (
    <button type="button" id="open-records" className="nav-row" onClick={open}>
      <Icon name="history" />
      <span className="flex-1 truncate">{t('过往记录')}</span>
      {study?.active && <Badge tone={tone[status]}>{ROOM_STATUS_LABELS[status]}</Badge>}
    </button>
  )
}

/** `onNavigate` lets a narrow window close the rail after a choice. */
export function WorkspaceRail({ onNavigate }: { onNavigate(): void }) {
  const { openSettings } = useStudio()
  const hasSnapshot = useStudioState((state) => state.snapshot !== null)
  return (
    <aside
      aria-label={t('新想法与项目')}
      className="flex h-full w-[240px] shrink-0 flex-col border-r border-line bg-rail"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3">
        <NewIdeaRow onNavigate={onNavigate} />
        <section aria-labelledby="projects-heading" className="mt-4 flex flex-col gap-1">
          <h2 id="projects-heading" className="section-label px-2 font-sans">
            {t('项目')}
          </h2>
          <ProjectList onNavigate={onNavigate} />
          <OpenRoomPanel onNavigate={onNavigate} />
        </section>
      </div>
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-line p-3">
        {hasSnapshot && <RecordsButton onNavigate={onNavigate} />}
        <button
          type="button"
          id="open-settings"
          className="nav-row"
          onClick={() => {
            openSettings('providers')
            onNavigate()
          }}
        >
          <Icon name="gear" />
          <span className="flex-1 truncate">{t('设置')}</span>
          <kbd className="keycap">{SHORTCUT_KEY} ,</kbd>
        </button>
      </div>
    </aside>
  )
}
