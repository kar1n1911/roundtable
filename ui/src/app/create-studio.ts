/** The services behind the UI, bundled into one object. */
import type { HostBridge } from '../bridge/types'
import { ConvergenceController } from '../features/convergence/convergence-controller'
import { QuotaController } from '../features/quota/quota-controller'
import { ProviderController } from '../features/settings/provider-controller'
import type { StudioController } from '../state/controller'
import { errorMessage } from '../state/errors'
import { IDEA_ROOM } from '../state/room-views'
import type { ConfirmRequest, SettingsTab, StudioStore, StudioView } from '../state/store'
import { type Preferences, applyPreferences, savePreferences } from '../state/theme'

/** Services every component may use. The object never changes, so it causes no re-render. */
export interface Studio {
  bridge: HostBridge
  store: StudioStore
  controller: StudioController
  convergence: ConvergenceController
  providers: ProviderController
  quota: QuotaController
  /** Runs an event handler and shows its error, if any, in the notice bar. */
  run(action: () => unknown): Promise<void>
  confirm(request: ConfirmRequest): void
  notify(text: string, tone?: 'info' | 'error'): void
  navigate(view: StudioView): void
  /** Shows the studio of a room, also when the room is open already. */
  openRoom(room: string): Promise<void>
  /** Like a new chat: an empty page for the next idea, or the idea that is still being worked on. */
  startNewIdea(): Promise<void>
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
  const navigate: Studio['navigate'] = (view) => {
    store.update({ settingsTab: null, recordsOpen: false })
    if (view === store.state.view) return
    store.update({ view, notice: null, confirmation: null })
  }
  const openRoom: Studio['openRoom'] = async (room) => {
    await controller.selectRoom(room)
    navigate('studio')
  }
  const convergence = new ConvergenceController(bridge, store)
  return {
    bridge,
    store,
    controller,
    convergence,
    providers: new ProviderController(bridge, store, () => controller.loadProviders()),
    quota: new QuotaController(bridge, store, controller, convergence),
    run,
    notify,
    confirm: (confirmation) => store.update({ confirmation }),
    openSettings: (settingsTab) => store.update({ settingsTab }),
    navigate,
    openRoom,
    async startNewIdea() {
      const text = store.form(IDEA_ROOM, 'omni-goal')
      const files = store.form(IDEA_ROOM, 'omni-files')
      if (text || (Array.isArray(files) && files.length)) {
        store.setForm(IDEA_ROOM, 'previous-idea', { text: text ?? '', files: files ?? [] })
        store.setForm(IDEA_ROOM, 'omni-goal', undefined)
        store.setForm(IDEA_ROOM, 'omni-files', undefined)
      }
      // Entering the room starts a new idea by itself.
      if (store.state.room !== IDEA_ROOM) return openRoom(IDEA_ROOM)
      navigate('studio')
      store.update({ ideaVisits: store.state.ideaVisits + 1 })
      await convergence.startNewIdea()
    },
    setPreferences(changes) {
      const locale = applyPreferences({ ...store.state, ...changes })
      store.update({ ...changes, locale })
      void run(() => savePreferences(bridge.storage, changes))
    },
  }
}
