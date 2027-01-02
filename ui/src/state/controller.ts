/** Moves data between the host bridge and the store, and drops answers for rooms already left. */
import { type HostBridge, type HostEvent, StillRunningError } from '../bridge/types'
import type {
  DirectoryOpenMode,
  PublishedDocument,
  RoomListEntry,
  RoomSnapshot,
  StudioCommand,
} from '../protocol/types'
import { errorMessage } from './errors'
import { IDEA_ROOM, hasActiveRun, readPlan, roomStatus } from './room-views'
import type { StudioStore } from './store'
import { t } from '../i18n'

/** Safety net for events lost while the machine slept or the stream was reconnecting. */
const POLL_INTERVAL_MS = 15_000

type CommandKind = 'short' | 'draft' | 'stop'

function commandKind({ domain, payload }: StudioCommand): CommandKind {
  if (domain === 'research' && payload.action === 'cancel') return 'stop'
  if (domain !== 'plan') return 'short'
  if (payload.action === 'stop') return 'stop'
  const isDraft = payload.action === 'generate_draft' || payload.action === 'revise_draft'
  return isDraft ? 'draft' : 'short'
}

/** A plan that is still being drafted does not count as a new version yet. */
function planVersion(snapshot: RoomSnapshot | null): number {
  const plan = snapshot && readPlan(snapshot)
  return plan && plan.status !== 'planning' ? plan.version : 0
}

export class StudioController {
  /** Rises with every room switch and command, so older reads cannot overwrite newer data. */
  private snapshotVersion = 0
  private navigationVersion = 0
  /** Published stages never change, so each is fetched once. */
  private readonly reports = new Map<string, PublishedDocument[]>()

  constructor(
    private readonly bridge: HostBridge,
    private readonly store: StudioStore,
  ) {}

  async start(): Promise<void> {
    this.bridge.subscribe((event) => this.handleEvent(event))
    setInterval(() => {
      if (!document.hidden) this.refreshInBackground()
    }, POLL_INTERVAL_MS)
    await this.loadInitialRoom()
  }

  /** Also the retry path when the backend was not running at startup. */
  async refresh(): Promise<void> {
    if (!this.store.state.room) return this.loadInitialRoom()
    this.store.markRoomChanged()
    await Promise.all([this.loadSnapshot(), this.loadRooms()])
    void this.loadRoomStatuses(this.store.state.rooms)
  }

  async selectRoom(room: string): Promise<void> {
    if (room === this.store.state.room) return
    const navigation = ++this.navigationVersion
    const command: StudioCommand = {
      domain: 'workspace',
      payload: { action: 'switch_room', room },
    }
    const snapshot = await this.bridge.request('studio.command', command)
    if (navigation === this.navigationVersion) await this.enterRoom(snapshot)
  }

  async openDirectory(path: string, mode: DirectoryOpenMode): Promise<void> {
    const navigation = ++this.navigationVersion
    const command: StudioCommand = {
      domain: 'workspace',
      payload: { action: 'open_directory', path, create_mode: mode },
    }
    const snapshot = await this.bridge.request('studio.command', command)
    if (navigation === this.navigationVersion) await this.enterRoom(snapshot)
  }

  /**
   * Runs one short command per room at a time. Drafts take minutes and stops must get through,
   * so neither waits for the others. Rejects on failure, so callers clear forms only on success.
   */
  execute(command: StudioCommand): Promise<void> {
    return this.submit(commandKind(command), () => this.bridge.request('studio.command', command))
  }

  /** Also for the other methods that change a room and answer with its snapshot. */
  async submit(kind: CommandKind, request: () => Promise<RoomSnapshot>): Promise<void> {
    const { room } = this.store.state
    this.reserve(room, kind)
    const version = ++this.snapshotVersion
    try {
      const snapshot = await request()
      if (room !== this.store.state.room) return
      if (kind !== 'draft') this.store.update({ notice: null })
      // Something else was read or changed meanwhile, so this answer may already be old.
      if (version === this.snapshotVersion && snapshot.room === room) this.acceptSnapshot(snapshot)
      else await this.loadSnapshot().catch(() => {})
    } catch (error) {
      if (kind === 'draft' && error instanceof StillRunningError) this.keepDrafting(room)
      throw error
    } finally {
      this.release(room, kind)
    }
  }

  async loadHistory(): Promise<void> {
    const room = this.store.state.room
    const { items } = await this.bridge.request('studio.history', { room })
    if (room === this.store.state.room) this.store.update({ history: items })
  }

  async loadReport(room: string, round: string, phase: string): Promise<PublishedDocument[]> {
    const key = `${room}/${round}/${phase}`
    const cached = this.reports.get(key)
    if (cached) return cached
    const { documents } = await this.bridge.request('studio.report', { room, round, phase })
    this.reports.set(key, documents)
    return documents
  }

  async loadProviders(): Promise<void> {
    const { providers } = await this.bridge.request('providers.list', {})
    this.store.update({ providers })
  }

  private async loadInitialRoom(): Promise<void> {
    const navigation = ++this.navigationVersion
    const { current, rooms } = await this.bridge.request('studio.rooms', {})
    if (navigation !== this.navigationVersion) return
    this.store.update({ rooms })
    this.store.enterRoom(current || rooms[0]?.room || IDEA_ROOM)
    void this.loadRoomStatuses(rooms)
    await this.loadSnapshot()
  }

  private async enterRoom(snapshot: RoomSnapshot): Promise<void> {
    // Coming back for an idea means a new one. Only a restart shows the last result again.
    this.store.enterRoom(snapshot.room, snapshot.room === IDEA_ROOM)
    this.acceptSnapshot(snapshot)
    await this.loadRooms()
  }

  private async loadRooms(): Promise<void> {
    const { rooms } = await this.bridge.request('studio.rooms', {})
    this.store.update({ rooms })
  }

  /** Reads the rooms that are not open, for the labels in the room list. */
  private async loadRoomStatuses(rooms: Pick<RoomListEntry, 'room'>[]): Promise<void> {
    const readStatus = async ({ room }: Pick<RoomListEntry, 'room'>) => {
      const [snapshot, { runs }] = await Promise.all([
        this.bridge.request('studio.command', {
          domain: 'discussion',
          // Only the state matters here, so skip the whole timeline.
          payload: { action: 'read', room, after: Number.MAX_SAFE_INTEGER },
        }),
        this.bridge.request('control.runs', { room }),
      ])
      this.store.setRoomStatus(room, roomStatus(snapshot))
      // The open room follows its runs itself and may know better by now.
      if (room !== this.store.state.room) this.store.setLive(room, hasActiveRun(runs))
    }
    const others = rooms.filter(({ room }) => room !== this.store.state.room)
    await Promise.allSettled(others.map(readStatus))
  }

  private async loadSnapshot(): Promise<void> {
    const version = ++this.snapshotVersion
    const room = this.store.state.room
    const snapshot = await this.bridge.request('studio.command', {
      domain: 'discussion',
      payload: { action: 'read', room, after: 0 },
    })
    const isCurrent = version === this.snapshotVersion && room === this.store.state.room
    if (isCurrent) this.acceptSnapshot(snapshot)
  }

  private acceptSnapshot(snapshot: RoomSnapshot): void {
    this.snapshotVersion += 1
    this.store.acceptSnapshot(snapshot)
    this.store.setRoomStatus(snapshot.room, roomStatus(snapshot))
    const draft = this.store.state.drafting.get(snapshot.room)
    const hasArrived = draft?.answerLost && planVersion(snapshot) > draft.previousVersion
    if (hasArrived) this.store.setDrafting(snapshot.room, null)
  }

  private reserve(room: string, kind: CommandKind): void {
    const { submitting, drafting, snapshot } = this.store.state
    if (kind === 'draft') {
      if (drafting.has(room)) throw new Error(t('正在起草计划，请等待完成或先停止'))
      this.store.update({ notice: null })
      this.store.setDrafting(room, { previousVersion: planVersion(snapshot), answerLost: false })
    }
    if (kind === 'short') {
      if (submitting.has(room)) throw new Error(t('正在提交，请稍后再试'))
      this.store.setSubmitting(room, true)
    }
  }

  private keepDrafting(room: string): void {
    const draft = this.store.state.drafting.get(room)
    if (draft) this.store.setDrafting(room, { ...draft, answerLost: true })
  }

  private release(room: string, kind: CommandKind): void {
    if (kind === 'short') return this.store.setSubmitting(room, false)
    const draft = this.store.state.drafting.get(room)
    if (!draft) return
    // Without an answer to wait for, only a stop or the new version ends the draft.
    const isFinished = kind === 'draft' ? !draft.answerLost : draft.answerLost
    if (isFinished) this.store.setDrafting(room, null)
  }

  private handleEvent(event: HostEvent): void {
    if (event.type === 'room.updated') {
      if (event.room === this.store.state.room) this.refreshInBackground()
      else void this.loadRoomStatuses([event])
      return
    }
    if (event.connected) this.refreshInBackground()
    else this.markOffline()
  }

  private markOffline(): void {
    const { snapshot } = this.store.state
    if (snapshot?.online) this.store.update({ snapshot: { ...snapshot, online: false } })
  }

  private refreshInBackground(): void {
    this.store.markRoomChanged()
    // A short command returns a newer snapshot itself.
    if (this.store.state.submitting.has(this.store.state.room)) return
    const work = this.store.state.room ? this.loadSnapshot() : this.loadInitialRoom()
    work.catch((error: unknown) => {
      this.markOffline()
      if (!this.store.state.snapshot) {
        this.store.update({ notice: { text: errorMessage(error), tone: 'error' } })
      }
    })
  }
}
