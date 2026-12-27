/** Connects to the host, restores the visual style and mounts the Studio. */
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { createStudio } from './app/create-studio'
import { StudioProvider } from './app/studio'
import { createHostBridge } from './bridge'
import { ErrorBoundary } from './components/ErrorBoundary'
import { StudioController } from './state/controller'
import { errorMessage } from './state/errors'
import { StudioStore } from './state/store'
import { applyStyle, loadStyle } from './state/theme'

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
  const style = await loadStyle(bridge.storage)
  applyStyle(style)
  const store = new StudioStore()
  store.update({ style })
  const studio = createStudio(bridge, store, new StudioController(bridge, store))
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
  root.textContent = `圆桌未能启动 · ${errorMessage(error)}`
})
