/** Continues, stops and hands over waiting work, and reads which accounts rest. */
import type { HostBridge } from '../../bridge/types'
import type { QuotaWait } from '../../protocol/types'
import type { StudioController } from '../../state/controller'
import type { StudioStore } from '../../state/store'
import type { ConvergenceController } from '../convergence/convergence-controller'

export class QuotaController {
  constructor(
    private readonly bridge: HostBridge,
    private readonly store: StudioStore,
    private readonly controller: StudioController,
    private readonly convergence: ConvergenceController,
  ) {}

  resume = (wait: QuotaWait) => this.change(wait, () => this.bridge.request('quota.resume', idOf(wait)))

  stop = (wait: QuotaWait) => this.change(wait, () => this.bridge.request('quota.stop', idOf(wait)))

  /** The engine checks that the member is independent and goes on at once. */
  replace = (wait: QuotaWait, member: string) =>
    this.change(wait, () => this.bridge.request('quota.replace', { ...idOf(wait), member }))

  private async change(wait: QuotaWait, request: Parameters<StudioController['submit']>[1]): Promise<void> {
    try {
      await this.controller.submit('short', request)
    } finally {
      // A refusal changes the wait as well, and a run is read apart from its room.
      if (wait.kind === 'converge') void this.convergence.refresh()
    }
  }

  /** Engines from before the cooldowns do not know the method, and the settings work without it. */
  async loadStatus(): Promise<void> {
    const status = await this.bridge.request('quota.status', {}).catch(() => null)
    this.store.update({ restingAccounts: status?.accounts ?? [] })
  }

  async setAutoResume(enabled: boolean): Promise<void> {
    const { accounts } = await this.bridge.request('quota.set_auto_resume', { enabled })
    this.store.update({ restingAccounts: accounts })
    await this.controller.refresh()
  }
}

const idOf = ({ room, id }: QuotaWait) => ({ room, waitId: id })
