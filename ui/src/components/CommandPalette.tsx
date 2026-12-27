/** Cmd/Ctrl + K: jump to a view or room, change the style, or run a common action. */
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import type { Studio } from '../app/create-studio'
import { useStudio, useStudioState } from '../app/studio'
import { TAB_LABELS, TAB_ORDER, roomTitle } from '../features/labels'
import { formTeam } from '../features/members/member-info'
import type { StudioState } from '../state/store'
import { VISUAL_STYLES } from '../state/theme'
import { Icon, type IconName } from './icons'
import { Modal } from './Modal'

interface PaletteCommand {
  id: string
  group: string
  label: string
  /** Shown on the right and searched as well. */
  hint: string
  icon: IconName
  run(): unknown
}

function listCommands(studio: Studio, state: Readonly<StudioState>): PaletteCommand[] {
  const pages = TAB_ORDER.map((tab) => ({
    id: `tab:${tab}`,
    group: '页面',
    label: TAB_LABELS[tab],
    hint: tab === state.activeTab ? '当前页面' : tab,
    icon: tab,
    run: () => studio.navigate(tab),
  }))
  const rooms = state.rooms.map((entry) => ({
    id: `room:${entry.room}`,
    group: '项目',
    label: roomTitle(entry),
    hint: entry.room === state.room ? '当前项目' : (entry.project?.path ?? entry.room),
    icon: entry.project ? ('folder' as const) : ('lounge' as const),
    run: () => studio.controller.selectRoom(entry.room),
  }))
  const styles = VISUAL_STYLES.map((style) => ({
    id: `style:${style.id}`,
    group: '界面风格',
    label: `${style.name} · ${style.englishName}`,
    hint: style.id === state.style ? '当前风格' : style.id,
    icon: 'palette' as const,
    run: () => studio.setStyle(style.id),
  }))
  const actions: PaletteCommand[] = [
    {
      id: 'action:team',
      group: '操作',
      label: '自动组队',
      hint: 'auto team',
      icon: 'team',
      run: () => formTeam(studio),
    },
    {
      id: 'action:refresh',
      group: '操作',
      label: '刷新',
      hint: 'refresh',
      icon: 'refresh',
      run: () => studio.controller.refresh(),
    },
  ]
  return [...pages, ...rooms, ...styles, ...actions]
}

function matches(command: PaletteCommand, query: string): boolean {
  const text = `${command.group} ${command.label} ${command.hint}`.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
}

export function CommandPalette({ onClose }: { onClose(): void }) {
  const studio = useStudio()
  const state = useStudioState((current) => current)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const commands = listCommands(studio, state).filter((command) => matches(command, query.trim()))
  const selected = commands[Math.min(selectedIndex, commands.length - 1)]

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected?.id])

  function choose(command: PaletteCommand | undefined): void {
    if (!command) return
    onClose()
    void studio.run(command.run)
  }

  function handleKey(event: KeyboardEvent): void {
    // Enter also confirms a word in a Chinese input method.
    if (event.nativeEvent.isComposing || !commands.length) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step) {
      event.preventDefault()
      const from = commands.indexOf(selected)
      setSelectedIndex((from + step + commands.length) % commands.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(selected)
    }
  }

  return (
    <Modal label="命令面板" onClose={onClose} className="w-[min(560px,94vw)]">
      <div className="flex items-center gap-2 border-b border-line px-4">
        <Icon name="search" />
        <input
          id="palette-query"
          className="h-12 flex-1 bg-transparent outline-none placeholder:text-muted"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={selected?.id}
          aria-label="搜索命令"
          placeholder="搜索页面、项目、风格或操作"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setSelectedIndex(0)
          }}
          onKeyDown={handleKey}
        />
        <kbd className="keycap">Esc</kbd>
      </div>
      <div
        ref={list}
        id="palette-list"
        role="listbox"
        aria-label="命令"
        className="max-h-[52vh] overflow-y-auto p-2"
      >
        {commands.map((command, index) => (
          <div key={command.id}>
            {command.group !== commands[index - 1]?.group && (
              <p className="section-label px-2 pt-2 pb-1">{command.group}</p>
            )}
            <div
              id={command.id}
              role="option"
              aria-selected={command === selected}
              className="nav-row cursor-pointer"
              onMouseMove={() => setSelectedIndex(index)}
              onClick={() => choose(command)}
            >
              <Icon name={command.icon} />
              <span className="shrink-0">{command.label}</span>
              <span className="ml-auto truncate font-mono text-[11.5px] opacity-70">
                {command.hint}
              </span>
            </div>
          </div>
        ))}
        {!commands.length && <p className="px-2 py-6 text-center text-muted">没有匹配的命令</p>}
      </div>
    </Modal>
  )
}
