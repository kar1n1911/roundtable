/** The services behind the UI, bundled into one object. */
import type { HostBridge } from '../bridge/types'
import { ConvergenceController } from '../features/convergence/convergence-controller'
import { ProviderController } from '../features/settings/provider-controller'
import type { StudioController } from '../state/controller'
import { errorMessage } from '../state/errors'
import type { ConfirmRequest, SettingsTab, StudioStore, StudioTab } from '../state/store'
import { type Preferences, applyPreferences, savePreferences } from '../state/theme'

/** Services every component may use. The object never changes, so it causes no re-render. */
export interface Studio {
  bridge: HostBridge
  store: StudioStore
  controller: StudioController
  convergence: ConvergenceController
  providers: ProviderController
  /** Runs an event handler and shows its error, if any, in the notice bar. */
  run(action: () => unknown): Promise<void>
  confirm(request: ConfirmRequest): void
  notify(text: string, tone?: 'info' | 'error'): void
  navigate(tab: StudioTab): void
  openSettings(tab: SettingsTab): void
  /** Changes the style, font, text size or language, and remembers the choice. */
  setPreferences(changes: Partial<Preferences>): void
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
    convergence: new ConvergenceController(bridge, store),
    providers: new ProviderController(bridge, store),
    run,
    notify,
    confirm: (confirmation) => store.update({ confirmation }),
    openSettings: (settingsTab) => store.update({ settingsTab }),
    navigate(tab) {
      store.update({ settingsTab: null })
      if (tab === store.state.activeTab) return
      store.update({ activeTab: tab, notice: null, confirmation: null })
    },
    setPreferences(changes) {
      const locale = applyPreferences({ ...store.state, ...changes })
      store.update({ ...changes, locale })
      void run(() => savePreferences(bridge.storage, changes))
    },
  }
}
