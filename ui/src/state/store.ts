/** The single observable source of UI state. Components read it; the controller writes server data. */
import type {
  AccountCooldown,
  ProjectBrief,
  ProviderInfo,
  ProviderStatus,
  RoomListEntry,
  RoomSnapshot,
  RunSnapshot,
  RunSummary,
  StageTargetKind,
  StudyHistoryItem,
} from '../protocol/types'
import type { Locale } from '../i18n'
import type { RoomStatus } from './room-views'
import { DEFAULT_PREFERENCES, type Preferences } from './theme'

/** The code plan covers the studio while the user reads it. */
export type StudioView = 'studio' | 'plan'

export type SettingsTab = 'providers' | 'appearance' | 'seats' | 'mcp'

export interface Notice {
  text: string
  tone: 'info' | 'error'
}

/** A plan draft in progress. It takes minutes, so it never blocks other commands. */
export interface DraftProgress {
  /** Plan version before drafting; a higher one means the draft has arrived. */
  previousVersion: number
  /** The host gave up waiting for the answer while the engine kept working. */
  answerLost: boolean
}

/** A question about a stage that a member is answering. */
export interface PendingQuestion {
  runId: string
  kind: StageTargetKind
  name: string
  question: string
  /** Explanations the run had before. One more means that the answer has arrived. */
  answered: number
  /** The host gave up waiting for the answer while the engine kept working. */
  answerLost: boolean
}

/** Convergence runs of the open room. */
export interface ConvergenceState {
  /** The run on screen. Null until the first answer. */
  run: RunSnapshot | null
  runs: RunSummary[]
  /** Null before the first answer, and with an engine that cannot describe projects. */
  brief: ProjectBrief | null
  asking: PendingQuestion | null
  /** An older run the user opened. Null follows the latest one. */
  pickedId: string | null
  /** The user is about to write a new idea, so a finished run stays closed. A run in progress ends this. */
  isNewIdea: boolean
  /** Why the last read failed. */
  failure: string
}

/** How the last look at the CLIs and services went. */
export interface ProviderCheck {
  checking: boolean
  /** At least one check has succeeded, so an empty list means that nothing is there. */
  checked: boolean
  failure: string
}

export interface ConfirmRequest {
  message: string
  confirmLabel?: string
  tone?: 'normal' | 'danger'
  onConfirm: () => unknown
}

export interface StudioState extends Preferences {
  /** Empty until the first room has been chosen. */
  room: string
  rooms: RoomListEntry[]
  /** What is going on in the rooms that are not open. */
  roomStatuses: ReadonlyMap<string, RoomStatus | null>
  /** Rooms with a convergence run in progress. */
  liveRooms: ReadonlySet<string>
  /** Rises when the user asks for a new idea in the open idea room, which resets the page. */
  ideaVisits: number
  view: StudioView
  /** The dialog with the studies and discussions of earlier versions. */
  recordsOpen: boolean
  /** Null while the room is loading. */
  snapshot: RoomSnapshot | null
  /** Rises when anything in the open room may have changed, also outside of `snapshot`. */
  roomRevision: number
  convergence: ConvergenceState
  history: StudyHistoryItem[]
  providers: ProviderInfo[]
  providerStatuses: ProviderStatus[]
  providerCheck: ProviderCheck
  /** Accounts without quota, as the settings last read them. */
  restingAccounts: AccountCooldown[]
  notice: Notice | null
  /** The open page of the settings dialog. Null while it is closed. */
  settingsTab: SettingsTab | null
  /** The question the user has to answer before a risky action runs. */
  confirmation: ConfirmRequest | null
  /** The language `localeSetting` resolves to. */
  locale: Locale
  forms: Readonly<Record<string, unknown>>
  /** Rooms with a short command on its way; a second one in the same room must wait. */
  submitting: ReadonlySet<string>
  /** Drafts in progress, by room. */
  drafting: ReadonlyMap<string, DraftProgress>
}

type StoreListener = (state: Readonly<StudioState>) => void

function formKey(room: string, key: string): string {
  return `${room}:${key}`
}

const NO_CONVERGENCE: ConvergenceState = {
  run: null,
  runs: [],
  brief: null,
  asking: null,
  pickedId: null,
  isNewIdea: false,
  failure: '',
}

const INITIAL_STATE: StudioState = {
  room: '',
  rooms: [],
  roomStatuses: new Map(),
  liveRooms: new Set(),
  ideaVisits: 0,
  view: 'studio',
  recordsOpen: false,
  snapshot: null,
  roomRevision: 0,
  convergence: NO_CONVERGENCE,
  history: [],
  providers: [],
  providerStatuses: [],
  providerCheck: { checking: false, checked: false, failure: '' },
  restingAccounts: [],
  notice: null,
  settingsTab: null,
  confirmation: null,
  ...DEFAULT_PREFERENCES,
  locale: 'zh',
  forms: {},
  submitting: new Set(),
  drafting: new Map(),
}

export class StudioStore {
  private current: StudioState = INITIAL_STATE
  private readonly listeners = new Set<StoreListener>()

  get state(): Readonly<StudioState> {
    return this.current
  }

  update(changes: Partial<StudioState>): void {
    const keys = Object.keys(changes) as (keyof StudioState)[]
    if (keys.every((key) => Object.is(this.current[key], changes[key]))) return
    this.current = { ...this.current, ...changes }
    for (const listener of this.listeners) listener(this.current)
  }

  /** An arrow function, so React can call it without its object. */
  readonly subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Switches rooms and drops everything that belonged to the previous one, forms excepted. */
  enterRoom(room: string, isNewIdea = false): void {
    this.update({
      room,
      view: 'studio',
      recordsOpen: false,
      snapshot: null,
      roomRevision: this.current.roomRevision + 1,
      convergence: { ...NO_CONVERGENCE, isNewIdea },
      history: [],
      notice: null,
      confirmation: null,
    })
  }

  markRoomChanged(): void {
    this.update({ roomRevision: this.current.roomRevision + 1 })
  }

  setSubmitting(room: string, active: boolean): void {
    const submitting = new Set(this.current.submitting)
    if (active) submitting.add(room)
    else submitting.delete(room)
    this.update({ submitting })
  }

  /** Null removes the entry. */
  setDrafting(room: string, progress: DraftProgress | null): void {
    const drafting = new Map(this.current.drafting)
    if (progress) drafting.set(room, progress)
    else drafting.delete(room)
    this.update({ drafting })
  }

  /** Keeps the old object when nothing changed, so polling does not repaint the page. */
  acceptSnapshot(snapshot: RoomSnapshot): void {
    if (JSON.stringify(snapshot) === JSON.stringify(this.current.snapshot)) return
    this.update({ snapshot })
  }

  setRoomStatus(room: string, status: RoomStatus | null): void {
    if ((this.current.roomStatuses.get(room) ?? null) === status) return
    this.update({ roomStatuses: new Map(this.current.roomStatuses).set(room, status) })
  }

  setLive(room: string, isLive: boolean): void {
    if (this.current.liveRooms.has(room) === isLive) return
    const liveRooms = new Set(this.current.liveRooms)
    if (isLive) liveRooms.add(room)
    else liveRooms.delete(room)
    this.update({ liveRooms })
  }

  /** Unsent text and settings survive tab and room switches because they are kept per room. */
  form(room: string, key: string): unknown {
    return this.current.forms[formKey(room, key)]
  }

  setForm(room: string, key: string, value: unknown): void {
    this.update({ forms: { ...this.current.forms, [formKey(room, key)]: value } })
  }

  /** Clears sent text unless the user has typed something new since. */
  clearSentText(room: string, key: string, sentText: string): void {
    const current = this.form(room, key)
    if (typeof current === 'string' && current.trim() === sentText.trim()) {
      this.setForm(room, key, undefined)
    }
  }
}
