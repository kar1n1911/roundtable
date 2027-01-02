/** Work that waits for quota: who ran out, when it goes on, what was kept, and the ways to decide. */
import type { ReactNode } from 'react'
import { useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { t } from '../../i18n'
import type { QuotaWait } from '../../protocol/types'
import { autoResume } from '../../state/quota'
import { Button, Card, Hint, Row, Warning } from '../../components/ui'
import { keptText, replaceText, waitLine, waitTitle } from './quota-text'
import { replacementsFor } from './replacements'

interface QuotaWaitProps {
  wait: QuotaWait
  /** Further buttons, such as the one that cancels the work. */
  children?: ReactNode
}

function ReplaceMember({ wait, disabled }: { wait: QuotaWait; disabled: boolean }) {
  const { quota, confirm } = useStudio()
  const snapshot = useSnapshot()
  const state = useStudioState((current) => current)
  const choices = replacementsFor(snapshot, wait, state)
  if (!choices.length) return null
  const askToReplace = (member: string) =>
    confirm({
      message: replaceText(wait, member),
      confirmLabel: t('换成员并继续'),
      onConfirm: () => quota.replace(wait, member),
    })
  return (
    <select
      className="input w-auto max-w-[200px] min-w-0 truncate"
      aria-label={t('换成员')}
      value=""
      disabled={disabled}
      onChange={(event) => askToReplace(event.target.value)}
    >
      <option value="" disabled>
        {t('换成员…')}
      </option>
      {choices.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  )
}

/** Without a frame, for places that have their own. */
export function QuotaWaitBody({ wait, children }: QuotaWaitProps) {
  const { quota } = useStudio()
  const snapshot = useSnapshot()
  const isSubmitting = useStudioState(({ submitting }) => submitting.has(snapshot.room))
  const disabled = !snapshot.online || isSubmitting
  const line = waitLine(wait, autoResume(snapshot))
  const kept = keptText(wait)
  return (
    <div className="flex flex-col gap-2" role="status" data-wait={wait.state}>
      <h3 className="text-[15px]">{waitTitle(wait)}</h3>
      {wait.state === 'needs_user' ? <Warning>{line}</Warning> : <Hint>{line}</Hint>}
      {kept && <Hint>{kept}</Hint>}
      {wait.state !== 'resuming' && (
        <Row>
          <Button variant="primary" icon="arrowRight" disabled={disabled} onPress={() => quota.resume(wait)}>
            {t('立即继续')}
          </Button>
          <ReplaceMember wait={wait} disabled={disabled} />
          {/* Otherwise nothing goes on by itself that could be stopped. */}
          {wait.resumeAtMs !== null && (
            <Button
              disabled={disabled}
              title={t('不再自动继续，已完成的部分保留，可以随时手动继续')}
              onPress={() => quota.stop(wait)}
            >
              {t('停止等待')}
            </Button>
          )}
          {children}
        </Row>
      )}
    </div>
  )
}

export function QuotaWaitCard(props: QuotaWaitProps) {
  return (
    <Card attention={props.wait.state === 'needs_user'}>
      <QuotaWaitBody {...props} />
    </Card>
  )
}
