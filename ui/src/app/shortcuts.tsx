/** Keyboard shortcuts of the whole window. */
import { useEffect, useRef } from 'react'
import { TAB_ORDER } from '../features/labels'
import { useStudio } from './studio'

/** Cmd/Ctrl + K for the palette, + comma for the settings, + 1 to 7 for the pages. */
export function useShortcuts(togglePalette: () => void): void {
  const { bridge, navigate, openSettings, store } = useStudio()
  const toggle = useRef(togglePalette)
  toggle.current = togglePalette

  useEffect(() => {
    function actionFor(key: string): (() => void) | null {
      if (key === 'k') return () => toggle.current()
      if (key === ',') return () => openSettings(store.state.settingsTab ?? 'providers')
      // Browsers and Orca keep the digits for their own tabs.
      const tab = bridge.capabilities.inDesktopWindow && /^[1-9]$/.test(key) && TAB_ORDER[Number(key) - 1]
      return tab ? () => navigate(tab) : null
    }
    const handleKey = (event: KeyboardEvent) => {
      const isShortcut = (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
      const action = isShortcut && actionFor(event.key.toLowerCase())
      if (!action) return
      event.preventDefault()
      action()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [bridge, navigate, openSettings, store])
}
