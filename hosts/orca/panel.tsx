// Orca's sidebar: shows the summary from sidebar-panel.ts and opens the Studio. Nothing else.
import { atom, Badge, Box, Button, Heading, plugin, read, Row, set, Stack, Text } from 'orca'
import type { PanelContext } from 'orca'
import type { SidebarSummary } from './sidebar-panel'

const summary = atom<SidebarSummary | null>(null)
const failure = atom('')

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
      <Text size="xs">{`成员 ${room.enabledMembers} / ${room.totalMembers} 已启用`}</Text>
      {room.study !== '' && <Text size="xs">{`研究 · ${room.study}`}</Text>}
      {room.plan !== '' && <Text size="xs">{`计划 · ${room.plan}`}</Text>}
    </Box>
  )
}

export default function Panel() {
  const room = read(summary)
  const online = room?.online === true
  return (
    <Stack gap="sm">
      <Row justify="between">
        <Heading>圆桌</Heading>
        <Badge tone={online ? 'success' : 'neutral'}>{online ? '在线' : '离线'}</Badge>
      </Row>
      <Button variant="solid" tone="accent" icon="expand" onPress={openStudio}>
        打开圆桌主页面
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
