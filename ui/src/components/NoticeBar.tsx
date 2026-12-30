/** The last message or error. Dialogs that cover the window show it as well. */
import { useStudio, useStudioState } from '../app/studio'
import { t } from '../i18n'
import { IconButton, Prose } from './ui'

export function NoticeBar() {
  const { store } = useStudio()
  const notice = useStudioState((state) => state.notice)
  return (
    <div role="status">
      {notice && (
        <div
          className={`notice flex items-start gap-2 border-b border-line px-5 py-2 ${notice.tone === 'error' ? 'notice-error bg-danger-tint text-danger' : 'bg-info-tint text-info'}`}
        >
          <Prose className="flex-1 self-center">{notice.text}</Prose>
          <IconButton icon="close" label={t('关闭提示')} onPress={() => store.update({ notice: null })} />
        </div>
      )}
    </div>
  )
}
