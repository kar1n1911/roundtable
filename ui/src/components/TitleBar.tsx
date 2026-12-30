/** Top window bar. In the desktop app it also is the window's drag handle. */
import { useStudio, useStudioState } from '../app/studio'
import { TAB_LABELS, roomTitle } from '../features/labels'
import { ConnectionPill } from '../features/settings/ConnectionPill'
import { StylePicker } from './StylePicker'
import { Icon } from './icons'
import { IconButton } from './ui'
import { t } from '../i18n'

export const isMac = /Mac/.test(navigator.platform)
export const SHORTCUT_KEY = isMac ? '⌘' : 'Ctrl'

interface TitleBarProps {
  railOpen: boolean
  inspectorOpen: boolean
  onToggleRail(): void
  onToggleInspector(): void
  onOpenPalette(): void
}

function ConnectionBadge() {
  const online = useStudioState((state) => state.snapshot?.online === true)
  const submitting = useStudioState((state) => state.submitting.has(state.room))
  const label = online ? t('在线') : t('离线')
  return (
    <span className={`badge ${online ? 'badge-good' : 'badge-warn'}`} role="status">
      <span className={`size-1.5 rounded-full bg-current ${submitting ? 'pulse' : ''}`} />
      {submitting ? t('处理中') : label}
    </span>
  )
}

function Breadcrumb() {
  const { activeTab, room, snapshot } = useStudioState((state) => state)
  const project = snapshot?.project
  const title = room && roomTitle({ room, project: project ?? null })
  // Tauri only drags from elements that carry the attribute themselves.
  return (
    <div data-tauri-drag-region className="flex min-w-0 items-center gap-2" title={project?.path}>
      <h1 data-tauri-drag-region className="truncate text-[15px]">
        {title || t('Roundtable · 圆桌')}
      </h1>
      <span data-tauri-drag-region className="hidden truncate text-muted sm:inline">
        / {TAB_LABELS[activeTab]}
      </span>
      {project && (
        <code data-tauri-drag-region className="hidden truncate text-xs text-muted xl:inline">
          {room}
        </code>
      )}
    </div>
  )
}

export function TitleBar(props: TitleBarProps) {
  const { bridge, controller, openSettings } = useStudio()
  // The desktop window draws its close, minimise and zoom buttons over this corner.
  const needsSafeZone = bridge.capabilities.inDesktopWindow && isMac
  return (
    <header
      data-tauri-drag-region
      className={`title-bar relative z-30 flex h-12 shrink-0 items-center gap-2 pr-3 ${needsSafeZone ? 'pl-[84px]' : 'pl-3'}`}
    >
      <IconButton
        icon="panelLeft"
        label={t('项目与导航')}
        pressed={props.railOpen}
        onPress={props.onToggleRail}
      />
      <Breadcrumb />
      <ConnectionBadge />
      <ConnectionPill />
      <div data-tauri-drag-region className="min-w-2 flex-1 self-stretch" />
      <div data-tauri-drag-region="false" className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          id="open-palette"
          className="btn btn-outline"
          aria-label={t('命令面板')}
          title={t('跳转、切换风格或执行操作')}
          onClick={props.onOpenPalette}
        >
          <Icon name="search" size={14} />
          <span className="hidden text-muted md:inline">{t('搜索或跳转')}</span>
          <kbd className="keycap hidden sm:inline-block">{SHORTCUT_KEY}</kbd>
          <kbd className="keycap hidden sm:inline-block">K</kbd>
        </button>
        <IconButton icon="refresh" label={t('刷新')} onPress={() => controller.refresh()} />
        <StylePicker />
        <IconButton
          icon="gear"
          label={t('设置（{shortcut}）', { shortcut: `${SHORTCUT_KEY} ,` })}
          onPress={() => openSettings('providers')}
        />
        <IconButton
          icon="panelRight"
          label={t('席位')}
          pressed={props.inspectorOpen}
          onPress={props.onToggleInspector}
        />
      </div>
    </header>
  )
}
