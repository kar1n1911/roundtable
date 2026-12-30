/** The answer of a live connection test. */
import { Icon } from '../../components/icons'
import { Prose } from '../../components/ui'
import { t } from '../../i18n'
import type { ProviderTestResult } from '../../protocol/types'
import { engineText } from '../../state/errors'
import { joinParts, shorten } from '../labels'

export function TestResult({ testing, result }: { testing: boolean; result: ProviderTestResult | null }) {
  const tone = !result ? 'bg-raised text-muted' : result.ok ? 'bg-good-tint text-good' : 'bg-danger-tint text-danger'
  return (
    <div
      role="status"
      data-test-result={testing ? 'running' : result?.ok ? 'ok' : 'failed'}
      className={`mx-3 mb-3 flex items-start gap-2 rounded-md px-3 py-2 text-[13px] ${tone}`}
    >
      {result && (
        <span className="pt-0.5">
          <Icon name={result.ok ? 'check' : 'close'} size={14} />
        </span>
      )}
      <Prose className="min-w-0 flex-1 select-text">
        {!result
          ? t('正在等待模型回复…')
          : result.ok
            ? joinParts(t('通过'), `${result.latencyMs} ms`, result.model) +
              (result.reply && t('（“{reply}”）', { reply: shorten(engineText(result.reply), 120) }))
            : engineText(result.error || t('测试没有通过，但后台没有说明原因'))}
      </Prose>
    </div>
  )
}
