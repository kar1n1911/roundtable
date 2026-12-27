/** The services behind the UI, bundled into one object. */
import type { HostBridge } from '../bridge/types'
import type { StudioController } from '../state/controller'
import { errorMessage } from '../state/errors'
import type { ConfirmRequest, StudioStore, StudioTab } from '../state/store'
import { type StyleId, applyStyle, saveStyle } from '../state/theme'

/** Services every component may use. The object never changes, so it causes no re-render. */
export interface Studio {
  bridge: HostBridge
  store: StudioStore
  controller: StudioController
  /** Runs an event handler and shows its error, if any, in the notice bar. */
  run(action: () => unknown): Promise<void>
  confirm(request: ConfirmRequest): void
  notify(text: string, tone?: 'info' | 'error'): void
  navigate(tab: StudioTab): void
  setStyle(style: StyleId): void
}

export function createStudio(
  bridge: HostBridge,
  store: StudioStore,
  controller: StudioController,
): Studio {
  const notify: Studio['notify'] = (text, tone = 'info') => store.update({ notice: { text, tone } })
  const run: Studio['run'] = async (action) => {
    try {
      await action()
    } catch (error) {
      notify(errorMessage(error), 'error')
    }
  }
  return {
    bridge,
    store,
    controller,
    run,
    notify,
    confirm: (confirmation) => store.update({ confirmation }),
    navigate(tab) {
      if (tab === store.state.activeTab) return
      store.update({ activeTab: tab, notice: null, confirmation: null })
    },
    setStyle(style) {
      applyStyle(style)
      store.update({ style })
      void run(() => saveStyle(bridge.storage, style))
    },
  }
}
