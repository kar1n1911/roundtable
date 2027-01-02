import type { MemberHealth, MemberRecord, ProviderInfo } from '../../protocol/types'
import type { Studio } from '../../app/create-studio'
import { localizedLabels, t } from '../../i18n'
import { formatTime, joinParts } from '../labels'

const HEALTH_LABELS = localizedLabels<MemberHealth>({
  ok: '正常',
  cooldown: '冷却中',
  failed: '调用失败',
  confirm: '待确认',
})
/** The engine stores a few states in English. */
const STATE_LABELS: Readonly<Record<string, string>> = localizedLabels({
  idle: '空闲',
  空闲: '空闲',
  工作中: '工作中',
})

export function memberStatus(member: MemberRecord): { label: string; tone: 'neutral' | 'good' | 'warn' } {
  if (member.paused) return { label: member.excluded ? t('已排除') : t('已暂停'), tone: 'neutral' }
  if (member.health === 'cooldown') {
    const returns = member.sleepUntil && t('约 {time} 恢复', { time: formatTime(new Date(member.sleepUntil)) })
    return { label: joinParts(HEALTH_LABELS.cooldown, returns || null), tone: 'neutral' }
  }
  if (member.health !== 'ok') return { label: HEALTH_LABELS[member.health], tone: 'warn' }
  return { label: STATE_LABELS[member.state] ?? (member.state || HEALTH_LABELS.ok), tone: 'good' }
}

/** The model decides when one provider offers several companies' models. */
export function companyLabel(member: MemberRecord, providers: ProviderInfo[]): string {
  if (member.model.startsWith('claude-')) return 'Anthropic'
  if (member.model.startsWith('gpt-')) return 'OpenAI'
  const company = providers.find((provider) => provider.id === member.runtime)?.company
  if (company === 'OpenAi') return 'OpenAI'
  return typeof company === 'string' ? company : ''
}

export async function formTeam({ controller, notify, store }: Studio): Promise<void> {
  notify(t('正在检测本机可用的模型…'))
  const payload = { action: 'auto_form_team', room: store.state.room } as const
  await controller.execute({ domain: 'member', payload })
}
