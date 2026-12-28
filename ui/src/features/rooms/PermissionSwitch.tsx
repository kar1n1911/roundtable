/** What the room's members may do on this machine. Full access needs a confirmation. */
import { useIsRoomLocked, useStudio } from '../../app/studio'
import { Segmented } from '../../components/fields'
import { Icon } from '../../components/icons'
import type { RoomSnapshot, WorkspacePermission } from '../../protocol/types'
import { PERMISSION_LABELS } from '../labels'
import { localizedLabels, t } from '../../i18n'

const PERMISSION_NOTES = localizedLabels<WorkspacePermission>({
  read: '成员不会直接修改项目',
  workspace: '成员可直接修改项目文件',
  full: '成员可读写项目外的文件',
})
const SHORT_LABELS = localizedLabels<WorkspacePermission>({
  read: '只读',
  workspace: '工作区',
  full: '完全',
})
const PERMISSIONS = Object.keys(PERMISSION_LABELS) as WorkspacePermission[]

export function PermissionSwitch({ snapshot }: { snapshot: RoomSnapshot }) {
  const { controller, confirm } = useStudio()
  const locked = useIsRoomLocked()
  const { room, permission } = snapshot

  function setPermission(next: WorkspacePermission): Promise<void> {
    const payload = { action: 'set_permission', room, permission: next } as const
    return controller.execute({ domain: 'workspace', payload })
  }

  function change(next: WorkspacePermission): unknown {
    if (next !== 'full') return setPermission(next)
    return confirm({
      message:
        t('本房间所有成员都能读取并向模型发送项目外文件，原生 CLI 可直接写入项目外文件并可能访问网络。仅在可信环境开启，后台重启后恢复只读。'),
      confirmLabel: t('开启完全访问'),
      tone: 'danger',
      onConfirm: () => setPermission('full'),
    })
  }

  return (
    <section className="flex flex-col gap-1.5 px-1">
      <h2 className="section-label flex items-center gap-1.5 px-1 font-sans">
        <Icon name="shield" size={13} />
        {t('项目权限')}
      </h2>
      <Segmented
        label={t('项目权限')}
        value={permission}
        options={PERMISSIONS.map((value) => ({
          value,
          label: SHORT_LABELS[value],
          title: PERMISSION_LABELS[value],
        }))}
        disabled={locked || !snapshot.online}
        onChange={change}
      />
      <p className={`px-1 text-xs ${permission === 'read' ? 'text-muted' : 'text-warn'}`}>
        {PERMISSION_NOTES[permission]}
      </p>
    </section>
  )
}
