/** Opens a project that exists, creates an empty one, or enters a room by name. */
import { useState } from 'react'
import { useStudio } from '../../app/studio'
import { TextField } from '../../components/fields'
import { Icon, type IconName } from '../../components/icons'
import { Button, Disclosure, Hint } from '../../components/ui'
import type { DirectoryOpenMode } from '../../protocol/types'
import { t } from '../../i18n'

/** The engine accepts the same names. */
const ROOM_NAME = /^[\p{L}\p{N}_-]{1,48}$/u

type PanelMode = 'open' | 'create'

export function OpenRoomPanel({ onNavigate }: { onNavigate(): void }) {
  const { controller } = useStudio()
  const [mode, setMode] = useState<PanelMode | null>(null)
  const [path, setPath] = useState('')
  const [roomName, setRoomName] = useState('')

  function finish(): void {
    setPath('')
    setRoomName('')
    setMode(null)
    onNavigate()
  }

  async function openDirectory(mode: DirectoryOpenMode): Promise<void> {
    const directory = path.trim()
    if (!directory) throw new Error(t('请填写项目目录'))
    await controller.openDirectory(directory, mode)
    finish()
  }

  async function enterRoom(room: string): Promise<void> {
    if (!ROOM_NAME.test(room)) throw new Error(t('房间名只能包含文字、数字、下划线和连字符，最多 48 个字符'))
    await controller.selectRoom(room)
    finish()
  }

  const toggles: { value: PanelMode; id: string; icon: IconName; label: string }[] = [
    { value: 'open', id: 'open-project', icon: 'folder', label: t('打开已有项目') },
    { value: 'create', id: 'create-project', icon: 'folderPlus', label: t('新建空项目') },
  ]
  return (
    <>
      {toggles.map(({ value, id, icon, label }) => (
        <button
          key={value}
          type="button"
          id={id}
          className="nav-row"
          aria-expanded={mode === value}
          onClick={() => setMode(mode === value ? null : value)}
        >
          <Icon name={icon} />
          {label}
        </button>
      ))}
      {mode && (
        <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-2.5">
          <TextField
            id="project-path"
            label={t('项目目录')}
            value={path}
            placeholder={t('绝对路径')}
            onChange={setPath}
          />
          {mode === 'open' ? (
            <Button icon="folder" variant="primary" onPress={() => openDirectory('existing')}>
              {t('打开现有目录')}
            </Button>
          ) : (
            <>
              <Button icon="branch" variant="primary" onPress={() => openDirectory('init_git_repo')}>
                {t('新建 Git 项目')}
              </Button>
              <Button icon="folderPlus" onPress={() => openDirectory('create_empty_folder')}>
                {t('新建空目录')}
              </Button>
            </>
          )}
          <Hint>{t('命令行成员会加载项目配置，只打开可信目录。')}</Hint>
          {mode === 'open' && (
            <Disclosure summary={t('按名称进入房间')}>
              <TextField
                id="room-name"
                label={t('房间名')}
                value={roomName}
                maxLength={48}
                onChange={setRoomName}
              />
              <Button icon="enter" onPress={() => enterRoom(roomName.trim())}>
                {t('进入房间')}
              </Button>
            </Disclosure>
          )}
        </div>
      )}
    </>
  )
}
