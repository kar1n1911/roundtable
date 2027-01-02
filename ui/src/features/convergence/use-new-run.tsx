/** What a new run needs, shared by the composer and the card of an unknown project. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { replacingRun } from '../quota/replacing'
import { shorten } from '../labels'
import { type Attachment, withAttachments } from './attachments'
import { type SeatChoice, nodesFor, pinnedSeats, usableProviders } from './seat-choice'
import { t } from '../../i18n'

const GOAL_FORM = 'omni-goal'
const NONE: never[] = []

export function useSeatChoice(): SeatChoice {
  const { peers } = useSnapshot()
  const providers = useStudioState((state) => state.providerStatuses)
  const { checked } = useStudioState((state) => state.providerCheck)
  // What is left out is remembered, so a model connected later takes part by default.
  const [left, setLeft] = useRoomForm<string[]>('omni-left-out', NONE)
  const pinned = pinnedSeats(peers, providers)
  const usable = usableProviders(providers)
  const chosen = usable.map(({ id }) => id).filter((id) => !left.includes(id))
  // The last selected model may have disconnected.
  const selected = chosen.length ? chosen : usable.map(({ id }) => id)
  const toggle = (id: string) => {
    if (!selected.includes(id)) setLeft(left.filter((entry) => entry !== id))
    else if (selected.length > 1) setLeft([...left, id])
  }
  return {
    pinned,
    usable,
    checked,
    selected,
    toggle,
    nodes: pinned.length || !selected.length ? undefined : nodesFor(selected),
  }
}

export function useAttachments() {
  return useRoomForm<Attachment[]>('omni-files', NONE)
}

/** The text is kept per room. An idea found in the records is put there as well. */
export const setGoalText = (store: ReturnType<typeof useStudio>['store'], room: string, text: string) =>
  store.setForm(room, GOAL_FORM, text)

export function useNewRun() {
  const studio = useStudio()
  const { convergence, store } = studio
  const { room, project } = useSnapshot()
  const [text, setText] = useRoomForm(GOAL_FORM, '')
  const [files, setFiles] = useAttachments()
  const seats = useSeatChoice()
  const goal = text.trim()

  const clear = () => {
    store.clearSentText(room, GOAL_FORM, goal)
    store.setForm(room, 'omni-files', undefined)
  }
  return {
    text,
    setText,
    files,
    setFiles,
    seats,
    /** An empty text analyzes the project as a whole. */
    analyze: () =>
      replacingRun(studio, async () => {
        await convergence.analyze(withAttachments(goal, files), seats.nodes)
        clear()
      }),
    start() {
      if (!goal) throw new Error(t('请先写下目标'))
      // The engine would make a title out of the files as well.
      const title = files.length ? shorten(goal, 48) : undefined
      const input = { goal: withAttachments(goal, files), title, nodes: seats.nodes }
      return replacingRun(studio, async () => {
        await convergence.start({ ...input, kind: project ? 'goal' : 'idea' })
        clear()
      })
    },
  }
}
