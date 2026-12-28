/** Starts, stops and follows the convergence runs of the open room. */
import type { HostBridge } from '../../bridge/types'
import type { RunSnapshot } from '../../protocol/types'
import { errorMessage } from '../../state/errors'
import type { ConvergenceState, StudioStore } from '../../state/store'
import { isRunActive } from './run-view'

export class ConvergenceController {
  /** The room and revision of the last read that was started. */
  private readKey = ''
  /** Rises when the user acts, so an answer from before cannot replace a newer one. */
  private version = 0
  private isReading = false
  private isStale = false

  constructor(
    private readonly bridge: HostBridge,
    private readonly store: StudioStore,
  ) {
    store.subscribe(() => this.follow())
  }

  /** Reads on every change in the room, but only while someone looks or a run is in progress. */
  private follow(): void {
    const { room, roomRevision, activeTab, convergence } = this.store.state
    if (!room || (activeTab !== 'convergence' && !isRunActive(convergence))) return
    const key = `${room}:${roomRevision}`
    if (key === this.readKey) return
    this.readKey = key
    void this.refresh()
  }

  /** One read at a time. A long run reports faster than it can be read, so changes are merged. */
  async refresh(): Promise<void> {
    this.isStale = true
    if (this.isReading) return
    this.isReading = true
    while (this.isStale) {
      this.isStale = false
      await this.read()
    }
    this.isReading = false
  }

  private async read(): Promise<void> {
    const { room, convergence } = this.store.state
    const version = this.version
    const isCurrent = () => version === this.version && room === this.store.state.room
    try {
      const [{ runs }, run] = await Promise.all([
        this.bridge.request('control.runs', { room }),
        this.bridge.request('control.snapshot', { room, runId: convergence.pickedId }),
      ])
      if (isCurrent()) this.accept({ runs, run, failure: '' })
    } catch (error) {
      if (isCurrent()) this.accept({ failure: errorMessage(error) })
    }
  }

  /** Keeps the old objects when nothing changed, so polling does not repaint the page. */
  private accept(changes: Partial<ConvergenceState>): void {
    const { convergence } = this.store.state
    const next = { ...convergence, ...changes }
    if (JSON.stringify(next) !== JSON.stringify(convergence)) this.store.update({ convergence: next })
  }

  /** The latest run is followed rather than picked, so the next one replaces it. */
  open(runId: string): Promise<void> {
    this.version += 1
    const isLatest = runId === this.store.state.convergence.runs[0]?.runId
    this.accept({ pickedId: isLatest ? null : runId })
    return this.refresh()
  }

  async start(goal: string): Promise<void> {
    const { room } = this.store.state
    this.show(room, await this.bridge.request('control.start', { room, goal }))
  }

  async cancel(): Promise<void> {
    const { room } = this.store.state
    this.show(room, await this.bridge.request('control.cancel', { room }))
  }

  private show(room: string, run: RunSnapshot): void {
    if (room !== this.store.state.room) return
    this.version += 1
    this.accept({ run, pickedId: null, failure: '' })
    void this.refresh()
  }
}
