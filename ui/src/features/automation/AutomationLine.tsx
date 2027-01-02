/** One line of progress. It opens to show what the engine decided and why. */
import { useSnapshot } from '../../app/studio'
import { Disclosure, Hint } from '../../components/ui'
import { readAutomation } from '../../state/automation'
import { formatElapsed } from '../convergence/run-view'
import { joinParts } from '../labels'
import { approvalText, logText, statusLine } from './automation-text'
import { t } from '../../i18n'

export function AutomationLine() {
  const view = readAutomation(useSnapshot())
  const line = statusLine(view)
  const approval = approvalText(view)
  if (!approval && !view.log.length) return line ? <Hint>{line}</Hint> : null
  return (
    <Disclosure className="text-[13px]" summary={joinParts(line, t('推进记录'))}>
      <ol className="flex max-h-72 flex-col gap-1 overflow-y-auto border-l-2 border-line pl-3 text-muted">
        {approval && <li className="text-ink">{approval}</li>}
        {view.log.map((entry, index) => (
          <li key={index} className="break-words whitespace-pre-wrap">
            {logText(entry)}
          </li>
        ))}
        {view.elapsedMs > 0 && <li>{t('模型与检查用时 {time}', { time: formatElapsed(view.elapsedMs) })}</li>}
      </ol>
    </Disclosure>
  )
}
