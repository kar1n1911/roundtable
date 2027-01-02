/** The one switch for automatic mode. The studio and the plan page show the same. */
import { useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { readAutomation } from '../../state/automation'
import { setAutoMode } from './automation-controls'
import { t } from '../../i18n'

export function AutoModeSwitch() {
  const studio = useStudio()
  const snapshot = useSnapshot()
  const isSubmitting = useStudioState(({ submitting }) => submitting.has(snapshot.room))
  const { enabled } = readAutomation(snapshot)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      className="auto-switch"
      disabled={!snapshot.online || isSubmitting}
      title={`${t('自动独立审稿。检查或复核未通过时，保留上一稿自动返工，最多 3 次。在设置中允许免人工批准后，还会自动批准并执行。最终合入始终由你决定。')}${
        enabled ? `\n${t('关闭后，自动推进的计划会在当前步骤结束时停下，可以随时继续。')}` : ''
      }`}
      onClick={() => void studio.run(() => setAutoMode(studio, !enabled))}
    >
      <span className="auto-track" aria-hidden="true" />
      {t('自动模式')}
    </button>
  )
}
