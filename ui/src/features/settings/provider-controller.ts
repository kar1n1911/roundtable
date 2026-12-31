/** Reads which CLIs and services are connected, changes their settings and tests them. */
import type { HostBridge } from '../../bridge/types'
import { t } from '../../i18n'
import type {
  ConfigureProviderInput,
  ProviderStatus,
  ProviderTestResult,
} from '../../protocol/types'
import { errorMessage } from '../../state/errors'
import type { StudioStore } from '../../state/store'
import { isConnected } from './provider-view'

export type ProviderChanges = Omit<ConfigureProviderInput, 'id'>

export class ProviderController {
  private wasOnline = false
  private reading: Promise<void> | null = null
  /** The user asked for a new check, which the engine's cache cannot answer. */
  private forcePending = false
  private forcing = false
  /** Rises with every saved change, so a check started before it cannot bring back old settings. */
  private version = 0
  private lastChange: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly bridge: HostBridge,
    private readonly store: StudioStore,
    /** Reads the providers that members can be added from. */
    private readonly loadProviderList: () => Promise<void>,
  ) {
    store.subscribe(() => this.follow())
    // Back from a terminal, the user expects a new login to be noticed.
    window.addEventListener('focus', () => {
      const { providerCheck, providerStatuses } = store.state
      if (providerCheck.checked && !providerStatuses.some(isConnected)) void this.refresh(true)
    })
  }

  /** Checks once the daemon answers, at startup and again after it was away. */
  private follow(): void {
    const { snapshot } = this.store.state
    if (!snapshot || snapshot.online === this.wasOnline) return
    this.wasOnline = snapshot.online
    if (snapshot.online) void this.refresh()
  }

  /**
   * Never rejects: the failure is kept in the store. Callers share a check in progress.
   * A forced one is repeated if the check had begun without it.
   */
  refresh(force = false): Promise<void> {
    this.forcePending ||= force && !this.forcing
    this.reading ??= this.read().finally(() => {
      this.reading = null
    })
    return this.reading
  }

  private async read(): Promise<void> {
    const { store } = this
    store.update({ providerCheck: { ...store.state.providerCheck, checking: true } })
    for (;;) {
      const version = this.version
      this.forcing = this.forcePending
      this.forcePending = false
      try {
        const { providers } = await this.bridge.request('providers.status', { force: this.forcing })
        if (version !== this.version || this.forcePending) continue
        store.update({
          providerStatuses: providers,
          providerCheck: { checking: false, checked: true, failure: '' },
        })
      } catch (error) {
        // A failed background poll must not swallow a manual retry.
        if (version !== this.version || this.forcePending) continue
        const { checked } = store.state.providerCheck
        store.update({ providerCheck: { checking: false, checked, failure: errorMessage(error) } })
      } finally {
        this.forcing = false
      }
      return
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
    return this.enqueue(async () => {
      const current = this.store.state.providerStatuses.find((provider) => provider.id === id)
      if (!current) return
      const input = typeof changes === 'function' ? changes(current) : changes
      await this.save({ id, ...(current.isCustom && { custom: true }), ...input })
      if (current.isCustom) await this.reloadList()
    })
  }

  /** The caller has made sure that the ID is free; the engine would change an existing one. */
  create(input: ConfigureProviderInput): Promise<void> {
    return this.enqueue(async () => {
      await this.save(input)
      await this.reloadList()
    })
  }

  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      const { ok, providers } = await this.bridge.request('providers.remove', { id })
      if (!ok) throw new Error(t('圆桌后台未能完成请求'))
      this.accept(providers)
      await this.reloadList()
    })
  }

  private enqueue(change: () => Promise<void>): Promise<void> {
    const result = this.lastChange.then(change)
    this.lastChange = result.catch(() => {})
    return result
  }

  private async save(input: ConfigureProviderInput): Promise<void> {
    const { provider } = await this.bridge.request('providers.configure', input)
    const all = this.store.state.providerStatuses
    const isNew = !all.some(({ id }) => id === provider.id)
    this.accept(isNew ? [...all, provider] : all.map((old) => (old.id === provider.id ? provider : old)))
  }

  private accept(providerStatuses: ProviderStatus[]): void {
    this.version += 1
    this.store.update({ providerStatuses })
    // The seats of the next convergence run may depend on it.
    this.store.markRoomChanged()
  }

  /** The change itself is already saved. The members page reads the list again when it opens. */
  private reloadList(): Promise<void> {
    return this.loadProviderList().catch(() => {})
  }

  /** Sends a short message to the model, so it uses a little quota. */
  test(id: string): Promise<ProviderTestResult> {
    return this.bridge.request('providers.test', { id })
  }
}
