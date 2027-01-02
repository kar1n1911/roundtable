/** Why something failed. Logs of tests and checks can have hundreds of lines and stay folded. */
import { engineText } from '../state/errors'
import { splitFailure } from '../state/failure'
import { CodeBlock, Disclosure, Warning } from './ui'
import { t } from '../i18n'

export function FailureText({ text }: { text: string }) {
  const { summary, log } = splitFailure(text)
  // Only the first line is a text the engine writes itself.
  const [first, ...rest] = summary.split('\n')
  const message = [engineText(first), ...rest].join('\n')
  if (!log) return <Warning>{message}</Warning>
  return (
    <div className="flex flex-col gap-1">
      <Warning>{message}</Warning>
      <Disclosure summary={t('完整日志')}>
        <CodeBlock>{log}</CodeBlock>
      </Disclosure>
    </div>
  )
}
