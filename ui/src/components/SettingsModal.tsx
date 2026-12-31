/** Cmd/Ctrl + comma: models and CLIs, appearance, seats of the project, and external tools. */
import { type ReactNode, useEffect } from 'react'
import { useStudio, useStudioState } from '../app/studio'
import { SeatsSettings } from '../features/members/SeatsSettings'
import { McpSettings } from '../features/settings/McpSettings'
import { ProvidersSettings } from '../features/settings/ProvidersSettings'
import { type Message, t } from '../i18n'
import type { SettingsTab } from '../state/store'
import { AppearanceSettings } from './AppearanceSettings'
import { Icon, type IconName } from './icons'
import { Modal } from './Modal'
import { NoticeBar } from './NoticeBar'
import { Hint, IconButton } from './ui'

const PAGES: { id: SettingsTab; label: Message; icon: IconName; Page: () => ReactNode }[] = [
  { id: 'providers', label: '模型与 CLI', icon: 'terminal', Page: ProvidersSettings },
  { id: 'appearance', label: '外观与语言', icon: 'palette', Page: AppearanceSettings },
  { id: 'seats', label: '高级席位', icon: 'members', Page: SeatsSettings },
  { id: 'mcp', label: '外部 MCP', icon: 'link', Page: McpSettings },
]

function SettingsDialog({ tab }: { tab: SettingsTab }) {
  const { openSettings, providers, store } = useStudio()
  const { label, Page } = PAGES.find(({ id }) => id === tab) ?? PAGES[0]
  const hasRoom = useStudioState((state) => state.snapshot !== null)
  const close = () => store.update({ settingsTab: null })
  useEffect(() => {
    void providers.refresh()
    // The user may have logged in to a CLI while the dialog was open.
    return () => void providers.refresh(true)
  }, [providers])
  return (
    <Modal label={t('设置')} onClose={close} className="mt-[7vh] w-[min(768px,94vw)] max-w-none">
      <div className="flex h-[min(680px,84vh)] flex-col sm:flex-row">
        <nav
          aria-label={t('设置')}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-line p-2 sm:w-[184px] sm:flex-col sm:border-r sm:border-b-0 sm:p-3"
        >
          <h2 className="hidden px-2 pb-2 text-[15px] sm:block">{t('设置')}</h2>
          {PAGES.map((page) => (
            <button
              key={page.id}
              type="button"
              data-settings-tab={page.id}
              aria-current={page.id === tab ? 'page' : undefined}
              className="nav-row w-auto shrink-0 sm:w-full"
              onClick={() => openSettings(page.id)}
            >
              <span className="hidden sm:inline">
                <Icon name={page.icon} />
              </span>
              {t(page.label)}
            </button>
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex shrink-0 items-center justify-between gap-2 py-2 pr-2 pl-5">
            <h3 className="text-[17px]">{t(label)}</h3>
            <IconButton icon="close" label={t('关闭设置')} onPress={close} />
          </header>
          <NoticeBar />
          <div key={tab} className="min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-5">
            {tab === 'seats' && !hasRoom ? <Hint>{t('正在读取圆桌…')}</Hint> : <Page />}
          </div>
        </div>
      </div>
    </Modal>
  )
}

export function SettingsModal() {
  const tab = useStudioState((state) => state.settingsTab)
  return tab && <SettingsDialog tab={tab} />
}
