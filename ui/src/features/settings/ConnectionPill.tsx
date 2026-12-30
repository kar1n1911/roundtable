/** Title bar: which CLIs are connected. Opens the settings page that explains and fixes it. */
import { useStudio, useStudioState } from '../../app/studio'
import { t } from '../../i18n'
import { pillView } from './provider-view'

export function ConnectionPill() {
  const { openSettings } = useStudio()
  const online = useStudioState((state) => state.snapshot?.online === true)
  const providers = useStudioState((state) => state.providerStatuses)
  const check = useStudioState((state) => state.providerCheck)
  // Without the daemon nothing is known about the CLIs.
  if (!online) return null
  const { tone, text, detail, count } = pillView(providers, check)
  return (
    <button
      type="button"
      id="open-provider-settings"
      className={`badge badge-${tone} shrink-0`}
      data-tone={tone}
      aria-label={t('模型与 CLI：{status}', { status: text })}
      title={detail || text}
      onClick={() => openSettings('providers')}
    >
      <span className={`size-1.5 rounded-full bg-current ${check.checking ? 'pulse' : ''}`} />
      <span className="hidden md:inline">{text}</span>
      <span className="tabular-nums md:hidden">{count}</span>
    </button>
  )
}
