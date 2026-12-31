/** Top window bar. In the desktop app it also is the window's drag handle. */
import { useEffect, useState } from 'react'
import { useStudio, useStudioState } from '../app/studio'
import { watchFullscreen } from '../bridge/tauri-window'
import { PERMISSION_LABELS, roomTitle } from '../features/labels'
import { ConnectionPill } from '../features/settings/ConnectionPill'
import { Icon } from './icons'
import { IconButton } from './ui'
import { t } from '../i18n'

export const isMac = /Mac/.test(navigator.platform)
export const SHORTCUT_KEY = isMac ? '⌘' : 'Ctrl'
export const NEW_IDEA_KEYS = isMac ? '⇧⌘N' : 'Ctrl Shift N'

interface TitleBarProps {
  railOpen: boolean
  onToggleRail(): void
  onOpenPalette(): void
}

/** Silent while everything works. */
function ActivityBadge() {
  const { controller, run } = useStudio()
  const isLoaded = useStudioState((state) => state.snapshot !== null)
  const online = useStudioState((state) => state.snapshot?.online === true)
  const submitting = useStudioState((state) => state.submitting.has(state.room))
  if (submitting) {
    return (
      <span className="badge badge-good shrink-0" role="status">
        <span className="pulse size-1.5 rounded-full bg-current" />
        {t('处理中')}
      </span>
    )
  }
  if (!isLoaded || online) return null
  return (
    <button
      type="button"
      id="retry-connection"
      className="badge badge-warn shrink-0"
      title={t('点击重新连接后台')}
      onClick={() => void run(() => controller.refresh())}
    >
      <Icon name="refresh" size={12} />
      {t('离线')}
    </button>
  )
}

/** Read-only is the normal case. Anything beyond it stays in sight. */
function PermissionBadge() {
  const { openSettings } = useStudio()
  const permission = useStudioState(({ snapshot }) => (snapshot?.project ? snapshot.permission : 'read'))
  if (permission === 'read') return null
  const label = PERMISSION_LABELS[permission]
  return (
    <button
      type="button"
      id="open-permission"
      className="badge badge-warn shrink-0"
      aria-label={t('项目权限：{label}', { label })}
      title={t('项目权限：{label}', { label })}
      onClick={() => openSettings('seats')}
    >
      <Icon name="shield" size={12} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  )
}

function Title() {
  const room = useStudioState((state) => state.room)
  const project = useStudioState((state) => state.snapshot?.project ?? null)
  // Tauri only drags from elements that carry the attribute themselves.
  return (
    <h1 data-tauri-drag-region className="min-w-0 truncate text-[15px]" title={project?.path}>
      {room ? roomTitle({ room, project }) : t('Roundtable · 圆桌')}
    </h1>
  )
}

/** The desktop window draws its close, minimise and zoom buttons over this corner, except in full screen. */
function useWindowButtons(): boolean {
  const { bridge } = useStudio()
  const hasButtons = bridge.capabilities.inDesktopWindow && isMac
  const [isFullscreen, setIsFullscreen] = useState(false)
  useEffect(() => (hasButtons ? watchFullscreen(setIsFullscreen) : undefined), [hasButtons])
  return hasButtons && !isFullscreen
}

export function TitleBar({ railOpen, onToggleRail, onOpenPalette }: TitleBarProps) {
  const needsSafeZone = useWindowButtons()
  return (
    <header
      data-tauri-drag-region
      className={`title-bar relative z-30 flex h-12 shrink-0 items-center gap-2 pr-3 ${needsSafeZone ? 'pl-[84px]' : 'pl-3'}`}
    >
      <IconButton icon="panelLeft" label={t('项目列表')} pressed={railOpen} onPress={onToggleRail} />
      <Title />
      <ActivityBadge />
      <div data-tauri-drag-region className="min-w-2 flex-1 self-stretch" />
      <div data-tauri-drag-region="false" className="flex shrink-0 items-center gap-1.5">
        <PermissionBadge />
        <ConnectionPill />
        <button
          type="button"
          id="open-palette"
          className="btn btn-ghost"
          aria-label={t('命令面板')}
          title={t('跳转、切换风格或执行操作')}
          onClick={onOpenPalette}
        >
          <Icon name="search" size={14} />
          <kbd className="keycap hidden sm:inline-block">{SHORTCUT_KEY} K</kbd>
        </button>
      </div>
    </header>
  )
}
