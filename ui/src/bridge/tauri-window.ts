/** State of the desktop app's own window. */
import type { Unsubscribe } from './types'

/** The transition to full screen resizes the page several times and ends after the last one. */
const SETTLE_MS = 700

/**
 * Asks the shell, because sizes do not tell: beside a camera housing a full screen window is as
 * tall as a maximized one. Allowed for local and daemon pages alike. A failed answer counts as no.
 */
export function watchFullscreen(listener: (isFullscreen: boolean) => void): Unsubscribe {
  const internals = window.__TAURI_INTERNALS__
  if (!internals) return () => {}
  let revision = 0
  let timer = 0
  const ask = () => {
    // Resize queries can resolve out of order during a full-screen transition.
    const request = ++revision
    void internals.invoke<boolean>('plugin:window|is_fullscreen').then(
      (value) => request === revision && listener(value === true),
      () => request === revision && listener(false),
    )
  }
  const handleResize = () => {
    ask()
    window.clearTimeout(timer)
    timer = window.setTimeout(ask, SETTLE_MS)
  }
  ask()
  window.addEventListener('resize', handleResize)
  return () => {
    revision++
    window.clearTimeout(timer)
    window.removeEventListener('resize', handleResize)
  }
}
