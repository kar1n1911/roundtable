// Orca's sidebar: shows the summary from sidebar-panel.ts and opens the Studio. Nothing else.
import { atom, Badge, Box, Button, Heading, plugin, read, Row, set, Stack, Text } from 'orca'
import type { PanelContext } from 'orca'
import { LOCALE_KEY, type SidebarSummary, sidebarLocale } from './sidebar-panel'
import { setActiveLocale, t } from '../../ui/src/i18n'

const summary = atom<SidebarSummary | null>(null)
const failure = atom('')
/** Written by the Studio. The worker translates the summary, this file the rest. */
const localeSetting = atom<string>(LOCALE_KEY, 'system', { persist: 'storage' })

async function loadSummary() {
  try {
    set(summary, await plugin.request('sidebar.summary', {}))
    set(failure, '')
  } catch (error) {
    set(failure, error instanceof Error ? error.message : String(error))
  }
}

async function openStudio() {
  try {
    await plugin.request('studio.open', {})
  } catch (error) {
    set(failure, error instanceof Error ? error.message : String(error))
  }
}

export function setup(context: PanelContext) {
  context.subscriptions.push(
    plugin.on('sidebar.summary', (next: SidebarSummary) => {
      set(summary, next)
      set(failure, '')
    }),
  )
  void loadSummary()
}

function RoomStatus({ room }: { room: SidebarSummary }) {
  return (
    <Box border radius="md" padding="sm" gap="xs">
      <Text weight="semibold">{room.projectName}</Text>
      <Text size="xs">{t('成员 {enabledMembers} / {totalMembers} 已启用', { enabledMembers: room.enabledMembers, totalMembers: room.totalMembers })}</Text>
      {room.study !== '' && <Text size="xs">{t('研究 · {study}', { study: room.study })}</Text>}
      {room.plan !== '' && <Text size="xs">{t('计划 · {plan}', { plan: room.plan })}</Text>}
    </Box>
  )
}

export default function Panel() {
  setActiveLocale(sidebarLocale(read(localeSetting)))
  const room = read(summary)
  const online = room?.online === true
  return (
    <Stack gap="sm">
      <Row justify="between">
        <Heading>{t('圆桌')}</Heading>
        <Badge tone={online ? 'success' : 'neutral'}>{online ? t('在线') : t('离线')}</Badge>
      </Row>
      <Button variant="solid" tone="accent" icon="expand" onPress={openStudio}>
        {t('打开圆桌主页面')}
      </Button>
      {read(failure) !== '' && <Text tone="danger">{read(failure)}</Text>}
      {room?.pending.map((item) => (
        <Text key={item} tone="warning">
          {item}
        </Text>
      ))}
      {online && room && <RoomStatus room={room} />}
    </Stack>
  )
}
