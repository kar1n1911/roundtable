/** Connects to the host, restores appearance and language, and mounts the Studio. */
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { createStudio } from './app/create-studio'
import { StudioProvider } from './app/studio'
import { createHostBridge } from './bridge'
import { ErrorBoundary } from './components/ErrorBoundary'
import { StudioController } from './state/controller'
import { errorMessage } from './state/errors'
import { StudioStore } from './state/store'
import { applyPreferences, loadPreferences } from './state/theme'
import { t } from './i18n'

function findOrCreateRoot(): HTMLElement {
  const existing = document.getElementById('app')
  if (existing) return existing
  // Orca opens the editor with an empty body.
  const element = document.createElement('div')
  element.id = 'app'
  document.body.append(element)
  return element
}

async function start(root: HTMLElement): Promise<void> {
  const bridge = await createHostBridge()
  const preferences = await loadPreferences(bridge.storage)
  const locale = applyPreferences(preferences)
  const store = new StudioStore()
  store.update({ ...preferences, locale })
  const studio = createStudio(bridge, store, new StudioController(bridge, store))
  // Follows a change of the system language while the page is open.
  window.addEventListener('languagechange', () => store.update({ locale: applyPreferences(store.state) }))
  createRoot(root).render(
    <StudioProvider value={studio}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StudioProvider>,
  )
}

const root = findOrCreateRoot()
start(root).catch((error: unknown) => {
  root.textContent = t('圆桌未能启动 · {error}', { error: errorMessage(error) })
})
