/** Starts, stops, follows, explains and changes the convergence runs of the open room. */
import { type HostBridge, StillRunningError } from '../../bridge/types'
import type { ProjectBrief, RunKind, RunSnapshot } from '../../protocol/types'
import { errorMessage } from '../../state/errors'
import type { ConvergenceState, PendingQuestion, StudioStore } from '../../state/store'
import { type Selection, isRunActive } from './run-view'
import { type RecoveryScope, hasArrived, recoveryTarget, targetKind } from './stage-target'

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
    const { room, roomRevision, view, convergence } = this.store.state
    if (!room || (view !== 'studio' && !isRunActive(convergence))) return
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
      const brief = await this.readBrief(room, run)
      if (isCurrent()) this.accept({ runs, run, brief, failure: '' })
    } catch (error) {
      if (isCurrent()) this.accept({ failure: errorMessage(error) })
    }
  }

  /**
   * The project hardly changes while a run writes its own files, so it is described once then.
   * Older engines cannot describe it at all, which must not hide the runs.
   */
  private async readBrief(room: string, run: RunSnapshot): Promise<ProjectBrief | null> {
    const { brief } = this.store.state.convergence
    if (brief?.room === room && run.running) return brief
    return this.bridge.request('control.project_brief', { room }).catch(() => null)
  }

  /** Keeps the old objects when nothing changed, so polling does not repaint the page. */
  private accept(changes: Partial<ConvergenceState>): void {
    const { convergence } = this.store.state
    const next = { ...convergence, ...changes }
    if (next.asking && next.run && hasArrived(next.asking, next.run)) next.asking = null
    if (next.isNewIdea && changes.run?.running) next.isNewIdea = false
    if (next.run) this.store.setLive(this.store.state.room, isRunActive(next))
    if (JSON.stringify(next) !== JSON.stringify(convergence)) this.store.update({ convergence: next })
  }

  /** The latest run is followed rather than picked, so the next one replaces it. */
  open(runId: string): Promise<void> {
    this.version += 1
    const { runs, isNewIdea, run } = this.store.state.convergence
    const isLatest = runId === runs[0]?.runId
    // Behind a new idea waits the latest run, which must not flash up before the chosen one.
    this.accept({ pickedId: isLatest ? null : runId, isNewIdea: false, run: isNewIdea && !isLatest ? null : run })
    return this.refresh()
  }

  /** Makes room for a new idea. A run in progress is shown instead. */
  startNewIdea(): Promise<void> {
    this.version += 1
    this.accept({ pickedId: null, isNewIdea: true })
    return this.refresh()
  }

  async start(input: { goal: string; kind: RunKind; title?: string; nodes?: string[] }): Promise<void> {
    const { room } = this.store.state
    this.show(room, await this.bridge.request('control.start', { room, ...input }))
  }

  /** An empty focus analyzes the project as a whole. */
  async analyze(focus: string, nodes?: string[]): Promise<void> {
    const { room } = this.store.state
    this.show(room, await this.bridge.request('control.analyze_project', { room, focus: focus || null, nodes }))
  }

  /** Resolves once the member has answered, or when the host stops waiting for it. */
  async explain(run: RunSnapshot, selection: Selection, question: string): Promise<void> {
    const { room } = this.store.state
    const { runId } = run
    const target = { targetKind: targetKind(selection), targetId: selection.name }
    const asking: PendingQuestion = {
      runId,
      kind: target.targetKind,
      name: selection.name,
      question,
      answered: run.explanations?.length ?? 0,
      answerLost: false,
    }
    this.store.update({ notice: null })
    this.accept({ asking })
    const isWaiting = () => room === this.store.state.room && this.store.state.convergence.asking === asking
    try {
      const answered = await this.bridge.request('control.explain', { room, runId, ...target, question })
      // Another run may be open by now. It shows the answer when the user returns to this one.
      if (room === this.store.state.room && this.store.state.convergence.run?.runId === runId) {
        this.version += 1
        this.accept({ run: answered })
        void this.refresh()
      }
      if (isWaiting()) this.accept({ asking: null })
    } catch (error) {
      const isLost = error instanceof StillRunningError
      if (isWaiting()) this.accept({ asking: isLost ? { ...asking, answerLost: true } : null })
      if (!isLost) throw error
    }
  }

  /** Opens the new run that carries the change. */
  async revise(run: RunSnapshot, selection: Selection, instruction: string): Promise<void> {
    const { room } = this.store.state
    const params = { room, runId: run.runId, targetKind: targetKind(selection), targetId: selection.name, instruction }
    this.show(room, await this.bridge.request('control.revise_stage', params))
  }

  /** Does work that did not pass again. The engine knows the objections, so the note may be empty. */
  async recover(run: RunSnapshot, scope: RecoveryScope, note: string): Promise<void> {
    const { room } = this.store.state
    const params = { room, runId: run.runId, ...recoveryTarget(run, scope), instruction: note }
    this.show(room, await this.bridge.request('control.revise_stage', params))
  }

  /** Resolves to the room of the new project. */
  async materialize(run: RunSnapshot, path: string): Promise<string> {
    const { room: sourceRoom } = this.store.state
    const params = { sourceRoom, runId: run.runId, path }
    return (await this.bridge.request('control.materialize_project', params)).room
  }

  async cancel(): Promise<void> {
    const { room } = this.store.state
    this.show(room, await this.bridge.request('control.cancel', { room }))
  }

  private show(room: string, run: RunSnapshot): void {
    if (room !== this.store.state.room) return
    this.version += 1
    // An earlier refusal no longer applies.
    this.store.update({ notice: null })
    this.accept({ run, pickedId: null, isNewIdea: false, failure: '' })
    void this.refresh()
  }
}
