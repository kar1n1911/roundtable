/** Cmd/Ctrl + K: jump to a view or room, change appearance or language, or run a common action. */
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { useStudio, useStudioState } from '../app/studio'
import { Icon } from './icons'
import { Modal } from './Modal'
import { type PaletteCommand, listCommands, matchesQuery } from './palette-commands'
import { t } from '../i18n'

export function CommandPalette({ onClose }: { onClose(): void }) {
  const studio = useStudio()
  const state = useStudioState((current) => current)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const commands = listCommands(studio, state).filter((command) => matchesQuery(command, query.trim()))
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
    <Modal label={t('命令面板')} onClose={onClose} className="w-[min(560px,94vw)]">
      <div className="flex items-center gap-2 border-b border-line px-4">
        <Icon name="search" />
        <input
          id="palette-query"
          className="h-12 flex-1 bg-transparent outline-none placeholder:text-muted"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={selected?.id}
          aria-label={t('搜索命令')}
          placeholder={t('搜索页面、项目、风格或操作')}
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
        aria-label={t('命令')}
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
        {!commands.length && <p className="px-2 py-6 text-center text-muted">{t('没有匹配的命令')}</p>}
      </div>
    </Modal>
  )
}
