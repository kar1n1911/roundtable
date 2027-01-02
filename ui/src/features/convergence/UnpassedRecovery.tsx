/** Shown on a finished run with open objections, or on one that did not complete. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { RecoveryCard } from '../../components/RecoveryCard'
import { replacingRun } from '../quota/replacing'
import { ItemLink, useRun } from './bits'
import { isRunActive, needsRecovery, unpassedItems } from './run-view'
import type { RecoveryScope } from './stage-target'
import { t } from '../../i18n'

export function UnpassedRecovery() {
  const studio = useStudio()
  const { convergence, store } = studio
  const { room, online } = useSnapshot()
  const { run } = useRun()
  const isActive = useStudioState((state) => isRunActive(state.convergence))
  const form = `recovery-note:${run.runId}`
  const [note, setNote] = useRoomForm(form, '')
  if (!needsRecovery(run)) return null
  const items = unpassedItems(run)
  const recover = (scope: RecoveryScope) =>
    replacingRun(studio, async () => {
      await convergence.recover(run, scope, note.trim())
      store.clearSentText(room, form, note)
    })
  return (
    <RecoveryCard
      key={room + form}
      id="recovery-note"
      title={items.length ? t('{count} 项内容复核未通过', { count: items.length }) : t('本次收敛未能完成')}
      items={items.length > 0 && items.map((name) => <ItemLink key={name} name={name} />)}
      note={note}
      onNoteChange={setNote}
      placeholder={t('备注（可选）：补充修改要求或复核说明…')}
      disabled={!online || isActive}
      onFix={items.length ? () => recover('unpassed') : undefined}
      onRewrite={() => recover('charter')}
    />
  )
}
