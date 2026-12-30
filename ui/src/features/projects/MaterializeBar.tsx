/** Turns the finished blueprint of an idea into a project on disk. */
import { useState } from 'react'
import { useRoomForm, useSnapshot, useStudio } from '../../app/studio'
import { Modal } from '../../components/Modal'
import { NoticeBar } from '../../components/NoticeBar'
import { TextField } from '../../components/fields'
import { Button, Card, Hint } from '../../components/ui'
import type { RunSnapshot } from '../../protocol/types'
import { t } from '../../i18n'

function MaterializeDialog({ run, onClose }: { run: RunSnapshot; onClose(): void }) {
  const { controller, convergence, notify } = useStudio()
  const { online } = useSnapshot()
  const [path, setPath] = useRoomForm('materialize-path', '')
  const create = async () => {
    const directory = path.trim()
    if (!directory) throw new Error(t('请填写项目目录'))
    const room = await convergence.materialize(run, directory)
    onClose()
    await controller.selectRoom(room)
    notify(t('项目已创建，蓝图和收敛过程已带入'))
  }
  return (
    <Modal label={t('落地为本地项目')} onClose={onClose} className="w-[min(520px,92vw)]">
      <NoticeBar />
      <div className="flex flex-col gap-4 p-5">
        <h2 className="text-[17px]">{t('落地为本地项目')}</h2>
        <TextField
          id="materialize-path"
          label={t('项目目录')}
          value={path}
          placeholder={t('绝对路径，新目录或空目录')}
          onChange={setPath}
        />
        <Hint>{t('会在此目录初始化 Git 仓库，写入并提交 BLUEPRINT.md，然后切换到新项目。')}</Hint>
        <div className="flex justify-end gap-2">
          <Button onPress={onClose}>{t('取消')}</Button>
          <Button variant="primary" icon="folderPlus" disabled={!online} onPress={create}>
            {t('创建并打开')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function MaterializeBar({ run }: { run: RunSnapshot }) {
  const [open, setOpen] = useState(false)
  return (
    <Card id="materialize-bar" className="materialize flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col">
        <strong className="font-medium">{t('蓝图已收敛，还没有对应的项目')}</strong>
        <Hint>{t('选一个目录，把蓝图变成真正的 Git 项目。')}</Hint>
      </div>
      <Button variant="primary" icon="folderPlus" onPress={() => setOpen(true)}>
        {t('落地创建为本地项目')}
      </Button>
      {open && <MaterializeDialog run={run} onClose={() => setOpen(false)} />}
    </Card>
  )
}
