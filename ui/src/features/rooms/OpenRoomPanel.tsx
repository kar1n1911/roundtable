/** Opens a project folder, a named room or the lounge without a project. */
import { useState } from 'react'
import { useStudio } from '../../app/studio'
import { TextField } from '../../components/fields'
import { Icon } from '../../components/icons'
import { Button, Hint } from '../../components/ui'
import type { DirectoryOpenMode } from '../../protocol/types'
import { t } from '../../i18n'

const LOUNGE_ROOM = 'main'
/** The engine accepts the same names. */
const ROOM_NAME = /^[\p{L}\p{N}_-]{1,48}$/u

export function OpenRoomPanel({ onNavigate }: { onNavigate(): void }) {
  const { controller } = useStudio()
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState('')
  const [roomName, setRoomName] = useState('')

  function finish(): void {
    setPath('')
    setRoomName('')
    setOpen(false)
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

  return (
    <>
      <button
        type="button"
        id="open-project"
        className="nav-row"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="plus" />
        {t('打开项目或房间')}
      </button>
      {open && (
        <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-2.5">
          <TextField
            id="project-path"
            label={t('项目目录')}
            value={path}
            placeholder={t('绝对路径')}
            onChange={setPath}
          />
          <Button icon="folder" variant="primary" onPress={() => openDirectory('existing')}>
            {t('打开现有目录')}
          </Button>
          <Button icon="folderPlus" onPress={() => openDirectory('create_empty_folder')}>
            {t('新建空目录')}
          </Button>
          <Button icon="branch" onPress={() => openDirectory('init_git_repo')}>
            {t('新建 Git 项目')}
          </Button>
          <Hint>{t('命令行成员会加载项目配置，只打开可信目录。')}</Hint>
          <TextField
            id="room-name"
            label={t('按名称进入房间')}
            value={roomName}
            maxLength={48}
            onChange={setRoomName}
          />
          <Button icon="enter" onPress={() => enterRoom(roomName.trim())}>
            {t('进入房间')}
          </Button>
          <Button icon="lounge" onPress={() => enterRoom(LOUNGE_ROOM)}>
            {t('无项目讨论')}
          </Button>
        </div>
      )}
    </>
  )
}
