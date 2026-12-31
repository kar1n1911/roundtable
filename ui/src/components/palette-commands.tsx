/** What the command palette offers, and how a query finds it. */
import type { Studio } from '../app/create-studio'
import { roomTitle } from '../features/labels'
import { formTeam } from '../features/members/member-info'
import { projectRooms } from '../features/rooms/room-order'
import { isConnected } from '../features/settings/provider-view'
import { LOCALE_SETTINGS, type Message, t } from '../i18n'
import { readPlan } from '../state/room-views'
import type { StudioState } from '../state/store'
import {
  FONTS,
  FONT_LABELS,
  FONT_SCALES,
  FONT_SCALE_LABELS,
  LOCALE_LABELS,
  type Preferences,
  VISUAL_STYLES,
} from '../state/theme'
import type { IconName } from './icons'
import { NEW_IDEA_KEYS, SHORTCUT_KEY } from './TitleBar'

export interface PaletteCommand {
  id: string
  group: string
  label: string
  /** Shown on the right and searched as well. */
  hint: string
  /** Only searched: finds a command by its name in the other language. */
  keywords?: string
  icon: IconName
  run(): unknown
}

/** One command per value of a preference. */
function preferenceCommands<Key extends keyof Preferences>(
  studio: Studio,
  state: Readonly<StudioState>,
  key: Key,
  group: Message,
  keywords: string,
  choices: { value: Preferences[Key]; label: string }[],
): PaletteCommand[] {
  return choices.map(({ value, label }) => ({
    id: `${key}:${value}`,
    group: t(group),
    label,
    hint: value === state[key] ? t('当前选项') : value,
    keywords: `${group} ${keywords}`,
    icon: 'palette',
    run: () => studio.setPreferences({ [key]: value }),
  }))
}

function appearanceCommands(studio: Studio, state: Readonly<StudioState>): PaletteCommand[] {
  const styles = VISUAL_STYLES.map(({ id, name, englishName }) => {
    const localName = t(name)
    return { value: id, label: localName === englishName ? localName : `${localName} · ${englishName}` }
  })
  const locales = LOCALE_SETTINGS.map((value) => ({ value, label: LOCALE_LABELS[value] }))
  const fonts = FONTS.map((value) => ({ value, label: FONT_LABELS[value] }))
  const scales = FONT_SCALES.map((value) => ({ value, label: FONT_SCALE_LABELS[value] }))
  return [
    ...preferenceCommands(studio, state, 'style', '界面风格', 'style theme', styles),
    ...preferenceCommands(studio, state, 'localeSetting', '界面语言', 'language chinese', locales),
    ...preferenceCommands(studio, state, 'font', '字体', 'font typeface', fonts),
    ...preferenceCommands(studio, state, 'fontScale', '字号', 'font text size', scales),
  ]
}

async function checkProviders({ notify, providers, store }: Studio): Promise<void> {
  await providers.refresh(true)
  const { providerCheck, providerStatuses: all } = store.state
  if (providerCheck.failure) throw new Error(providerCheck.failure)
  const connected = all.filter(isConnected)
  notify(t('已连接 {n} / {total} 个模型入口', { n: connected.length, total: all.length }))
}

export function listCommands(studio: Studio, state: Readonly<StudioState>): PaletteCommand[] {
  const pages: PaletteCommand[] = [
    {
      id: 'page:studio',
      group: t('页面'),
      label: t('工作台'),
      hint: state.view === 'studio' ? t('当前页面') : 'studio',
      keywords: 'studio',
      icon: 'convergence',
      run: () => studio.navigate('studio'),
    },
    {
      id: 'page:records',
      group: t('页面'),
      label: t('过往记录'),
      hint: 'history',
      icon: 'history',
      run: () => studio.store.update({ recordsOpen: true }),
    },
  ]
  if (state.snapshot && readPlan(state.snapshot)) {
    pages.push({
      id: 'page:plan',
      group: t('页面'),
      label: t('代码执行计划'),
      hint: state.view === 'plan' ? t('当前页面') : 'plan',
      keywords: 'plan delivery 交付',
      icon: 'plan',
      run: () => studio.navigate('plan'),
    })
  }
  const rooms = projectRooms(state).map((entry) => ({
    id: `room:${entry.room}`,
    group: t('项目'),
    label: roomTitle(entry),
    hint: entry.room === state.room ? t('当前项目') : (entry.project?.path ?? entry.room),
    icon: entry.project ? ('folder' as const) : ('lounge' as const),
    run: () => studio.openRoom(entry.room),
  }))
  const actions: PaletteCommand[] = [
    {
      id: 'action:new-idea',
      group: t('操作'),
      label: t('新想法'),
      hint: studio.bridge.capabilities.inDesktopWindow ? NEW_IDEA_KEYS : 'new idea',
      keywords: 'new idea chat 新建 想法',
      icon: 'pencil',
      run: studio.startNewIdea,
    },
    {
      id: 'action:team',
      group: t('操作'),
      label: t('自动组队'),
      hint: 'auto team',
      icon: 'team',
      run: () => formTeam(studio),
    },
    {
      id: 'action:seats',
      group: t('操作'),
      label: t('高级席位与项目权限'),
      hint: 'seats',
      keywords: 'members permission 成员 权限',
      icon: 'members',
      run: () => studio.openSettings('seats'),
    },
    {
      id: 'action:settings',
      group: t('操作'),
      label: t('打开设置：模型与 CLI 接入'),
      hint: `${SHORTCUT_KEY} ,`,
      keywords: 'settings providers cli 设置 claude codex',
      icon: 'gear',
      run: () => studio.openSettings('providers'),
    },
    {
      id: 'action:check-providers',
      group: t('操作'),
      label: t('检测所有 CLI 连接状态'),
      hint: 'refresh cli',
      keywords: 'connections providers 连接 检测',
      icon: 'refresh',
      run: () => checkProviders(studio),
    },
    {
      id: 'action:refresh',
      group: t('操作'),
      label: t('刷新'),
      hint: 'refresh',
      icon: 'refresh',
      run: () => studio.controller.refresh(),
    },
  ]
  return [...actions, ...rooms, ...pages, ...appearanceCommands(studio, state)]
}

export function matchesQuery(command: PaletteCommand, query: string): boolean {
  const { group, label, hint, keywords = '' } = command
  const text = `${group} ${label} ${hint} ${keywords}`.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
}
