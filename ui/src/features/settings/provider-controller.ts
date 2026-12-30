/** Reads which CLIs and services are connected, changes their settings and tests them. */
import type { HostBridge } from '../../bridge/types'
import type {
  ConfigureProviderInput,
  ProviderStatus,
  ProviderTestResult,
} from '../../protocol/types'
import { errorMessage } from '../../state/errors'
import type { StudioStore } from '../../state/store'

export type ProviderChanges = Omit<ConfigureProviderInput, 'id'>

export class ProviderController {
  private wasOnline = false
  private reading: Promise<void> | null = null
  /** Rises with every saved change, so a check started before it cannot bring back old settings. */
  private version = 0
  private lastChange: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly bridge: HostBridge,
    private readonly store: StudioStore,
  ) {
    store.subscribe(() => this.follow())
  }

  /** Checks once the daemon answers, at startup and again after it was away. */
  private follow(): void {
    const { snapshot } = this.store.state
    if (!snapshot || snapshot.online === this.wasOnline) return
    this.wasOnline = snapshot.online
    if (snapshot.online) void this.refresh()
  }

  /** Never rejects: the failure is kept in the store. Callers share a check in progress. */
  refresh(): Promise<void> {
    this.reading ??= this.read().finally(() => {
      this.reading = null
    })
    return this.reading
  }

  private async read(): Promise<void> {
    const { store } = this
    store.update({ providerCheck: { ...store.state.providerCheck, checking: true } })
    try {
      let version: number
      let providers: ProviderStatus[]
      do {
        version = this.version
        providers = (await this.bridge.request('providers.status', {})).providers
      } while (version !== this.version)
      store.update({
        providerStatuses: providers,
        providerCheck: { checking: false, checked: true, failure: '' },
      })
    } catch (error) {
      const { checked } = store.state.providerCheck
      store.update({ providerCheck: { checking: false, checked, failure: errorMessage(error) } })
    }
  }

  /**
   * Saves changes one after another. A function sees the result of the change before it, so
   * quick clicks on several models do not undo each other.
   */
  configure(
    id: string,
    changes: ProviderChanges | ((provider: ProviderStatus) => ProviderChanges),
  ): Promise<void> {
    const change = this.lastChange.then(() => this.save(id, changes))
    this.lastChange = change.catch(() => {})
    return change
  }

  private async save(
    id: string,
    changes: ProviderChanges | ((provider: ProviderStatus) => ProviderChanges),
  ): Promise<void> {
    const current = this.store.state.providerStatuses.find((provider) => provider.id === id)
    if (!current) return
    const input = typeof changes === 'function' ? changes(current) : changes
    const { provider } = await this.bridge.request('providers.configure', { id, ...input })
    this.version += 1
    this.store.update({
      providerStatuses: this.store.state.providerStatuses.map((entry) =>
        entry.id === id ? provider : entry,
      ),
    })
    // The seats of the next convergence run may depend on it.
    this.store.markRoomChanged()
  }

  /** Sends a short message to the model, so it uses a little quota. */
  test(id: string): Promise<ProviderTestResult> {
    return this.bridge.request('providers.test', { id })
  }
}
