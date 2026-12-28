/** Asks before an action that loses content, spends quota or sends material out. */
import { useStudio, useStudioState } from '../app/studio'
import { Modal } from './Modal'
import { Button, Prose } from './ui'
import { t } from '../i18n'

export function ConfirmDialog() {
  const { store } = useStudio()
  const request = useStudioState((state) => state.confirmation)
  if (!request) return null
  const close = () => store.update({ confirmation: null })
  const confirm = () => {
    // Close first, so a second click cannot repeat the action.
    close()
    return request.onConfirm()
  }
  return (
    <Modal label={t('请确认')} role="alertdialog" onClose={close} className="w-[min(440px,92vw)]">
      <div className="flex flex-col gap-4 p-5">
        <Prose>{request.message}</Prose>
        {/* The safe choice comes first and gets the focus. */}
        <div className="flex justify-end gap-2">
          <Button onPress={close}>{t('取消')}</Button>
          <Button variant={request.tone === 'danger' ? 'danger' : 'primary'} onPress={confirm}>
            {request.confirmLabel ?? t('确认')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
