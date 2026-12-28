/** React access to the studio's services and state. */
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import type { RoomSnapshot } from '../protocol/types'
import { errorMessage } from '../state/errors'
import { isPlanning, isRoomBusy } from '../state/room-views'
import type { StudioState } from '../state/store'
import type { Studio } from './create-studio'
import { t } from '../i18n'

const StudioContext = createContext<Studio | null>(null)
export const StudioProvider = StudioContext.Provider

export function useStudio(): Studio {
  const studio = useContext(StudioContext)
  if (!studio) throw new Error(t('缺少 StudioProvider'))
  return studio
}

/** The selector has to return a value that stays identical while nothing changed. */
export function useStudioState<Value>(selector: (state: Readonly<StudioState>) => Value): Value {
  const { store } = useStudio()
  return useSyncExternalStore(store.subscribe, () => selector(store.state))
}

/** The open room. Pages are only mounted once it has loaded. */
export function useSnapshot(): RoomSnapshot {
  const snapshot = useStudioState((state) => state.snapshot)
  if (!snapshot) throw new Error(t('房间尚未载入'))
  return snapshot
}

/** State of an unfinished form. It is kept per room and survives leaving the page. */
export function useRoomForm<Value>(
  key: string,
  initialValue: Value,
): [Value, (value: Value) => void] {
  const { store } = useStudio()
  const room = useStudioState((state) => state.room)
  const stored = useStudioState((state) => state.forms[`${room}:${key}`]) as Value | undefined
  const setValue = useCallback(
    (value: Value) => store.setForm(room, key, value),
    [store, room, key],
  )
  return [stored === undefined ? initialValue : stored, setValue]
}

/** True while a plan is drafted for the open room, from this page or from anywhere else. */
export function useIsDrafting(): boolean {
  const startedHere = useStudioState(({ drafting, room }) => drafting.has(room))
  const reportedByEngine = useStudioState(({ snapshot }) => snapshot && isPlanning(snapshot))
  return startedHere || reportedByEngine === true
}

/** Members and new studies are locked while any longer work runs in the room. */
export function useIsRoomLocked(): boolean {
  const isDrafting = useIsDrafting()
  const isBusy = useStudioState(({ snapshot }) => snapshot && isRoomBusy(snapshot))
  return isDrafting || isBusy === true
}

export interface AsyncResource<Value> {
  data: Value | null
  failure: string
  retry(): void
}

/** Loads data when `key` changes and ignores answers for an earlier key. */
export function useAsyncResource<Value>(
  key: string,
  load: () => Promise<Value>,
): AsyncResource<Value> {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ key: string; data: Value | null; failure: string }>()
  useEffect(() => {
    let isCurrent = true
    setResult(undefined)
    load().then(
      (data) => isCurrent && setResult({ key, data, failure: '' }),
      (error: unknown) => isCurrent && setResult({ key, data: null, failure: errorMessage(error) }),
    )
    return () => {
      isCurrent = false
    }
    // `load` is a new function on every render; the key says when its result would differ.
  }, [key, attempt])
  const current = result?.key === key ? result : undefined
  return {
    data: current?.data ?? null,
    failure: current?.failure ?? '',
    retry: () => setAttempt((count) => count + 1),
  }
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}
